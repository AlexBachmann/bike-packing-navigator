import { Injectable, computed, signal } from '@angular/core';
import {
  EmpiricalClimbStats,
  EmpiricalCohortsFile,
  EmpiricalHazardsFile,
  EmpiricalPhysicsModel,
  EmpiricalSegmentsFile,
  EmpiricalStopsFile,
  GhostIndexFile,
  GhostTrackFile,
  RouteEmpiricalBundle
} from '../../data/models/empirical.model';
import { resolveBaseHref } from '../../system/http/base-href.interceptor';

/**
 * Signal-based store for optional compiled empirical race-telemetry datasets.
 * Zero upward imports (never imports RouteLoaderService, RouteDataService, or EtaPhysicsService).
 */
@Injectable({
  providedIn: 'root'
})
export class EmpiricalDataService {
  readonly physicsModel = signal<EmpiricalPhysicsModel | null>(null);
  readonly segments = signal<EmpiricalSegmentsFile | null>(null);
  readonly stops = signal<EmpiricalStopsFile | null>(null);
  readonly hazards = signal<EmpiricalHazardsFile | null>(null);
  readonly cohorts = signal<EmpiricalCohortsFile | null>(null);
  readonly climbs = signal<EmpiricalClimbStats[]>([]);
  readonly ghostIndex = signal<GhostIndexFile | null>(null);

  readonly isLoading = signal<boolean>(false);
  readonly activeRouteId = signal<string | null>(null);
  readonly revision = signal<number>(0);

  readonly hasEmpiricalData = computed(
    () => this.physicsModel() !== null && (this.segments()?.segments?.length ?? 0) > 0
  );

  readonly climbStatsById = computed(() => {
    const map = new Map<string, EmpiricalClimbStats>();
    for (const c of this.climbs()) {
      map.set(c.climbId, c);
    }
    return map;
  });

  private readonly ghostCache = new Map<string, GhostTrackFile>();
  private loadSeq = 0;

  applyBundle(bundle: RouteEmpiricalBundle | null | undefined, routeId: string | null = null): void {
    this.activeRouteId.set(routeId);
    if (!bundle) {
      this.physicsModel.set(null);
      this.segments.set(null);
      this.stops.set(null);
      this.hazards.set(null);
      this.cohorts.set(null);
      this.climbs.set([]);
      this.ghostIndex.set(null);
      this.ghostCache.clear();
      this.revision.update((v) => v + 1);
      return;
    }

    this.physicsModel.set(bundle.physicsModel ?? null);
    this.segments.set(bundle.segments ?? null);
    this.stops.set(bundle.stops ?? null);
    this.hazards.set(bundle.hazards ?? null);
    this.cohorts.set(bundle.cohorts ?? null);
    this.climbs.set(Array.isArray(bundle.climbs) ? bundle.climbs : []);
    this.ghostIndex.set(bundle.ghostIndex ?? null);
    this.revision.update((v) => v + 1);
  }

  clear(): void {
    this.loadSeq++;
    this.isLoading.set(false);
    this.applyBundle(null, null);
  }

  /**
   * Progressively fetches the compiled empirical bundle for a route.
   * Probes `physics-model.json` first so routes without historical telemetry return `null` after 1 404.
   */
  async loadForRoute(routeId: string): Promise<RouteEmpiricalBundle | null> {
    if (!routeId) {
      this.clear();
      return null;
    }

    const seq = ++this.loadSeq;
    this.activeRouteId.set(routeId);
    this.isLoading.set(true);

    try {
      const base = `/data/routes/${routeId}/empirical`;
      const modelRes = await fetch(resolveBaseHref(`${base}/physics-model.json`));
      if (seq !== this.loadSeq) return null;
      if (!modelRes || !modelRes.ok) {
        this.applyBundle(null, routeId);
        return null;
      }

      const physicsModel: EmpiricalPhysicsModel = await modelRes.json();
      if (seq !== this.loadSeq) return null;

      const [segmentsRes, stopsRes, hazardsRes, cohortsRes, climbsRes, ghostIdxRes] = await Promise.all([
        fetch(resolveBaseHref(`${base}/segments.json`)),
        fetch(resolveBaseHref(`${base}/stops.json`)),
        fetch(resolveBaseHref(`${base}/hazards.json`)),
        fetch(resolveBaseHref(`${base}/cohorts.json`)),
        fetch(resolveBaseHref(`${base}/climbs.json`)),
        fetch(resolveBaseHref(`${base}/ghosts/index.json`))
      ]);
      if (seq !== this.loadSeq) return null;

      const [segments, stops, hazards, cohorts, climbs, ghostIndex] = await Promise.all([
        segmentsRes.ok ? (segmentsRes.json() as Promise<EmpiricalSegmentsFile>) : Promise.resolve({ binSizeKm: 1, segments: [] }),
        stopsRes.ok ? (stopsRes.json() as Promise<EmpiricalStopsFile>) : Promise.resolve({ bivvyClusters: [], townTax: [], hiddenCandidates: [] }),
        hazardsRes.ok ? (hazardsRes.json() as Promise<EmpiricalHazardsFile>) : Promise.resolve({ scratchBinSizeKm: 25, scratchCountsByBin: [], scratchHotspots: [], navigationTraps: [], historicalReroutes: [] }),
        cohortsRes.ok ? (cohortsRes.json() as Promise<EmpiricalCohortsFile>) : Promise.resolve({ checkpoints: [], archetypes: [] }),
        climbsRes.ok ? (climbsRes.json() as Promise<EmpiricalClimbStats[]>) : Promise.resolve([]),
        ghostIdxRes.ok ? (ghostIdxRes.json() as Promise<GhostIndexFile>) : Promise.resolve({ ghosts: [] })
      ]);
      if (seq !== this.loadSeq) return null;

      const bundle: RouteEmpiricalBundle = {
        physicsModel,
        segments,
        stops,
        hazards,
        cohorts,
        climbs,
        ghostIndex
      };
      this.ghostCache.clear();
      this.applyBundle(bundle, routeId);
      return bundle;
    } catch {
      if (seq === this.loadSeq) {
        this.applyBundle(null, routeId);
      }
      return null;
    } finally {
      if (seq === this.loadSeq) {
        this.isLoading.set(false);
      }
    }
  }

  /** Lazily loads and caches a single ghost track JSON by ID. */
  async loadGhostTrack(routeId: string, ghostId: string): Promise<GhostTrackFile | null> {
    if (!routeId || !ghostId) return null;
    const cacheKey = `${routeId}::${ghostId}`;
    const cached = this.ghostCache.get(cacheKey);
    if (cached) return cached;

    const entry = this.ghostIndex()?.ghosts?.find((g) => g.id === ghostId);
    const relPath = entry?.file ?? `ghosts/${ghostId}.json`;

    try {
      const url = resolveBaseHref(`/data/routes/${routeId}/empirical/${relPath}`);
      const res = await fetch(url);
      if (!res || !res.ok) return null;
      const track: GhostTrackFile = await res.json();
      if (track && Array.isArray(track.samples)) {
        this.ghostCache.set(cacheKey, track);
        return track;
      }
      return null;
    } catch {
      return null;
    }
  }
}
