import { Injectable, computed, inject, signal } from '@angular/core';
import {
  AtlasClimbSummary,
  AtlasMapMarker,
  AtlasRouteDetail,
  AtlasTownSummary,
  SITE_CONFIG,
  formatFileSizeMb,
} from '../data';
import { AtlasDataService, SeoService } from '../system';

export type ClimbCategoryFilter = 'all' | 'HC' | 'Cat 1' | 'Cat 2' | 'Cat 3' | 'Cat 4' | 'iconic';

@Injectable()
export class RouteDetailViewModel {
  private readonly atlasData = inject(AtlasDataService);
  private readonly seo = inject(SeoService);

  readonly pwaUrl = SITE_CONFIG.pwaUrl;
  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly route = signal<AtlasRouteDetail | null>(null);

  readonly climbSearch = signal('');
  readonly climbCategory = signal<ClimbCategoryFilter>('iconic');
  readonly climbPageSize = 10;
  readonly climbPage = signal(1);
  readonly townSearch = signal('');
  readonly townPageSize = 12;
  readonly townPage = signal(1);

  readonly gpxSizeLabel = computed(() => formatFileSizeMb(this.route()?.gpxSizeBytes ?? 0));

  readonly mapMarkers = computed<readonly AtlasMapMarker[]>(() => {
    const r = this.route();
    if (!r || r.track.length === 0) return [];
    const first = r.track[0];
    const last = r.track[r.track.length - 1];
    const markers: AtlasMapMarker[] = [
      { lat: first[0], lon: first[1], label: r.startLocation || 'Start', kind: 'start' },
      { lat: last[0], lon: last[1], label: r.endLocation || 'Finish', kind: 'summit' },
    ];
    if (r.towns.length > 0 && r.distanceKm > 0) {
      const candidates = r.towns.filter(
        (t) => t.routeKm >= r.distanceKm * 0.15 && t.routeKm <= r.distanceKm * 0.85,
      );
      const usedSlugs = new Set<string>();
      for (const frac of [0.25, 0.5, 0.75]) {
        const targetKm = r.distanceKm * frac;
        let best: AtlasTownSummary | null = null;
        let bestDist = Infinity;
        for (const t of candidates) {
          if (usedSlugs.has(t.slug)) continue;
          const d = Math.abs(t.routeKm - targetKm);
          if (d < bestDist) {
            bestDist = d;
            best = t;
          }
        }
        if (best) {
          usedSlugs.add(best.slug);
          markers.push({ lat: best.lat, lon: best.lon, label: best.name, kind: 'town' });
        }
      }
    }
    return markers;
  });

  readonly filteredClimbs = computed<readonly AtlasClimbSummary[]>(() => {
    const r = this.route();
    if (!r) return [];
    const q = this.climbSearch().trim().toLowerCase();
    const cat = this.climbCategory();
    return r.climbs.filter((c) => {
      if (cat === 'iconic' && !c.isIconic) return false;
      if (cat !== 'all' && cat !== 'iconic' && c.category !== cat) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  });

  readonly filteredTowns = computed<readonly AtlasTownSummary[]>(() => {
    const r = this.route();
    if (!r) return [];
    const q = this.townSearch().trim().toLowerCase();
    if (!q) return r.towns;
    return r.towns.filter((t) => t.name.toLowerCase().includes(q));
  });

  readonly paginatedClimbs = computed<readonly AtlasClimbSummary[]>(() => {
    const items = this.filteredClimbs();
    const start = (this.climbPage() - 1) * this.climbPageSize;
    return items.slice(start, start + this.climbPageSize);
  });

  readonly paginatedTowns = computed<readonly AtlasTownSummary[]>(() => {
    const items = this.filteredTowns();
    const start = (this.townPage() - 1) * this.townPageSize;
    return items.slice(start, start + this.townPageSize);
  });

  setClimbSearch(q: string): void {
    this.climbSearch.set(q);
    this.climbPage.set(1);
  }

  setClimbCategory(cat: ClimbCategoryFilter): void {
    this.climbCategory.set(cat);
    this.climbPage.set(1);
  }

  setTownSearch(q: string): void {
    this.townSearch.set(q);
    this.townPage.set(1);
  }

  readonly climbCounts = computed(() => {
    const climbs = this.route()?.climbs ?? [];
    const counts: Record<string, number> = { all: climbs.length, iconic: 0 };
    for (const c of climbs) {
      counts[c.category] = (counts[c.category] ?? 0) + 1;
      if (c.isIconic) counts['iconic'] += 1;
    }
    return counts;
  });

  async load(routeSlug: string): Promise<void> {
    this.loading.set(true);
    this.notFound.set(false);
    this.climbSearch.set('');
    this.climbCategory.set('iconic');
    this.climbPage.set(1);
    this.townSearch.set('');
    this.townPage.set(1);

    const data = await this.atlasData.getRoute(routeSlug);
    if (!data) {
      this.route.set(null);
      this.notFound.set(true);
      this.loading.set(false);
      return;
    }
    this.route.set(data);
    this.climbCategory.set(data.climbs.some((c) => c.isIconic) ? 'iconic' : 'all');
    this.loading.set(false);

    this.seo.setMeta({
      title: `${data.name} Route Atlas — GPX, ${data.climbCount} Climbs & ${data.townCount} Towns`,
      description: `${data.distanceKm} km, +${data.elevationGainM.toLocaleString()} m across ${data.startLocation} to ${data.endLocation}. Download GPX, explore ${data.climbCount} climbs, and browse ${data.townCount} resupply towns.`,
      urlPath: `routes/${data.routeSlug}`,
      keywords: `${data.name}, GPX download, bikepacking climbs, resupply towns, ${data.startLocation}`,
      schema: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${data.name} Route Atlas`,
        description: data.description,
        url: this.seo.resolveUrl(`routes/${data.routeSlug}`),
      },
    });
  }
}
