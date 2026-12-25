import { Injectable, computed, inject, signal } from '@angular/core';
import {
  AtlasMapMarker,
  AtlasPlaceGroup,
  AtlasTownDetail,
  AtlasTownPlace,
  SITE_CONFIG,
} from '../data';
import { AtlasDataService, SeoService } from '../system';

export const PLACE_GROUP_LABELS: Readonly<Record<'all' | AtlasPlaceGroup, string>> = {
  all: 'All',
  grocery: 'Grocery',
  lodging: 'Lodging',
  campground: 'Camp',
  bike_shop: 'Bike Shop',
  dining: 'Dining',
  water: 'Water',
  services: 'Services',
  other: 'Other',
};

const GROUP_ORDER: readonly AtlasPlaceGroup[] = [
  'grocery',
  'lodging',
  'campground',
  'bike_shop',
  'dining',
  'water',
  'services',
  'other',
];

@Injectable()
export class TownDetailViewModel {
  private readonly atlasData = inject(AtlasDataService);
  private readonly seo = inject(SeoService);

  readonly pwaUrl = SITE_CONFIG.pwaUrl;
  readonly pageSize = 10;

  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly data = signal<AtlasTownDetail | null>(null);

  readonly selectedGroup = signal<'all' | AtlasPlaceGroup>('all');
  readonly searchQuery = signal('');
  readonly sortBy = signal<'distance' | 'name'>('distance');
  readonly currentPage = signal(1);

  readonly filterPills = computed(() => {
    const d = this.data();
    if (!d) return [];
    const pills: { key: 'all' | AtlasPlaceGroup; label: string; count: number }[] = [
      { key: 'all', label: 'All', count: d.places.length },
    ];
    for (const grp of GROUP_ORDER) {
      const cnt = d.town.categoryCounts[grp] ?? 0;
      if (cnt > 0) {
        pills.push({ key: grp, label: PLACE_GROUP_LABELS[grp], count: cnt });
      }
    }
    return pills;
  });

  readonly filteredPlaces = computed<readonly AtlasTownPlace[]>(() => {
    const d = this.data();
    if (!d) return [];
    const grp = this.selectedGroup();
    const q = this.searchQuery().trim().toLowerCase();
    const sort = this.sortBy();

    const out = d.places.filter((p) => {
      if (grp !== 'all' && p.group !== grp) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.address.toLowerCase().includes(q) &&
        !p.type.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    if (sort === 'name') {
      return [...out].sort((a, b) => a.name.localeCompare(b.name));
    }
    return [...out].sort((a, b) => a.distanceToTrailKm - b.distanceToTrailKm || a.name.localeCompare(b.name));
  });

  readonly paginatedPlaces = computed<readonly AtlasTownPlace[]>(() => {
    const items = this.filteredPlaces();
    const start = (this.currentPage() - 1) * this.pageSize;
    return items.slice(start, start + this.pageSize);
  });

  readonly mapMarkers = computed<readonly AtlasMapMarker[]>(() => {
    const d = this.data();
    if (!d) return [];
    const markers: AtlasMapMarker[] = [
      { lat: d.town.lat, lon: d.town.lon, label: d.town.name, kind: 'town' },
    ];
    for (const p of d.places.slice(0, 12)) {
      const kind: AtlasMapMarker['kind'] =
        p.group === 'grocery' || p.group === 'lodging' || p.group === 'campground' || p.group === 'bike_shop' || p.group === 'water'
          ? p.group
          : 'other';
      markers.push({ lat: p.lat, lon: p.lon, label: p.name, kind });
    }
    return markers;
  });

  setGroup(group: 'all' | AtlasPlaceGroup): void {
    this.selectedGroup.set(group);
    this.currentPage.set(1);
  }

  setSearch(q: string): void {
    this.searchQuery.set(q);
    this.currentPage.set(1);
  }

  setSort(sort: 'distance' | 'name'): void {
    this.sortBy.set(sort);
    this.currentPage.set(1);
  }

  groupLabel(group: AtlasPlaceGroup): string {
    return PLACE_GROUP_LABELS[group] ?? group;
  }

  async load(routeSlug: string, townSlug: string): Promise<void> {
    this.loading.set(true);
    this.notFound.set(false);
    this.selectedGroup.set('all');
    this.searchQuery.set('');
    this.sortBy.set('distance');
    this.currentPage.set(1);

    const detail = await this.atlasData.getTown(routeSlug, townSlug);
    if (!detail) {
      this.data.set(null);
      this.notFound.set(true);
      this.loading.set(false);
      return;
    }
    this.data.set(detail);
    this.loading.set(false);

    const t = detail.town;
    const r = detail.route;
    this.seo.setMeta({
      title: `${t.name} Resupply & Lodging — ${r.name} (KM ${t.routeKm.toFixed(1)})`,
      description: `${t.poiCount} mapped resupply and lodging options in ${t.name} on ${r.name}: grocery stores, hotels, campgrounds, bike shops, opening hours, and Google Maps links.`,
      urlPath: `routes/${r.routeSlug}/towns/${t.slug}`,
      keywords: `${t.name}, ${r.name}, resupply, grocery, lodging, bikepacking`,
      schema: {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: `${t.name} Resupply & Lodging Directory`,
        numberOfItems: detail.places.length,
        url: this.seo.resolveUrl(`routes/${r.routeSlug}/towns/${t.slug}`),
      },
    });
  }
}
