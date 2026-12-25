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
  readonly climbCategory = signal<ClimbCategoryFilter>('all');
  readonly townSearch = signal('');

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
    if (r.towns.length > 0) {
      const step = Math.max(1, Math.floor(r.towns.length / 3));
      for (let i = step; i < r.towns.length - 1 && markers.length < 5; i += step) {
        const t = r.towns[i];
        markers.push({ lat: t.lat, lon: t.lon, label: t.name, kind: 'town' });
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
    this.climbCategory.set('all');
    this.townSearch.set('');

    const data = await this.atlasData.getRoute(routeSlug);
    if (!data) {
      this.route.set(null);
      this.notFound.set(true);
      this.loading.set(false);
      return;
    }
    this.route.set(data);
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
