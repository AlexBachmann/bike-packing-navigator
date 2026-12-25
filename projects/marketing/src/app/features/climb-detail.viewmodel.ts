import { Injectable, computed, inject, signal } from '@angular/core';
import {
  AtlasClimbDetail,
  AtlasLeaderboardEntry,
  AtlasMapMarker,
  SITE_CONFIG,
} from '../data';
import { AtlasDataService, SeoService } from '../system';

@Injectable()
export class ClimbDetailViewModel {
  private readonly atlasData = inject(AtlasDataService);
  private readonly seo = inject(SeoService);

  readonly pwaUrl = SITE_CONFIG.pwaUrl;
  readonly pageSize = 10;

  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly data = signal<AtlasClimbDetail | null>(null);

  readonly searchQuery = signal('');
  readonly selectedYear = signal<'all' | number>('all');
  readonly selectedCategory = signal<'all' | 'singlespeed' | 'women' | 'men'>('all');
  readonly currentPage = signal(1);

  readonly availableYears = computed<readonly number[]>(() => {
    const lb = this.data()?.empirical?.leaderboard ?? [];
    const years = new Set<number>();
    for (const row of lb) years.add(row.year);
    return Array.from(years).sort((a, b) => b - a);
  });

  readonly filteredLeaderboard = computed<readonly AtlasLeaderboardEntry[]>(() => {
    const lb = this.data()?.empirical?.leaderboard ?? [];
    const q = this.searchQuery().trim().toLowerCase();
    const yr = this.selectedYear();
    const cat = this.selectedCategory();
    return lb.filter((row) => {
      if (yr !== 'all' && row.year !== yr) return false;
      const rc = (row.category ?? '').toLowerCase();
      if (cat === 'singlespeed' && !rc.includes('single') && !rc.includes('ss')) return false;
      if (cat === 'women' && !rc.includes('women') && !rc.includes('female')) return false;
      if (cat === 'men' && (rc.includes('women') || rc.includes('female'))) return false;
      if (q && !(row.name ?? '').toLowerCase().includes(q) && !rc.includes(q)) {
        return false;
      }
      return true;
    });
  });

  readonly paginatedLeaderboard = computed<readonly AtlasLeaderboardEntry[]>(() => {
    const items = this.filteredLeaderboard();
    const start = (this.currentPage() - 1) * this.pageSize;
    return items.slice(start, start + this.pageSize);
  });

  readonly peakArrivalHour = computed<{ hour: number; label: string; count: number } | null>(() => {
    const hist = this.data()?.empirical?.arrivalHourHistogram;
    if (!hist || hist.length === 0) return null;
    let bestHr = 0;
    let bestVal = -1;
    for (let i = 0; i < hist.length; i++) {
      if (hist[i] > bestVal) {
        bestVal = hist[i];
        bestHr = i;
      }
    }
    if (bestVal <= 0) return null;
    return { hour: bestHr, label: `${String(bestHr).padStart(2, '0')}:00`, count: bestVal };
  });

  readonly histogramMax = computed(() => {
    const hist = this.data()?.empirical?.arrivalHourHistogram ?? [];
    return Math.max(1, ...hist);
  });

  readonly mapMarkers = computed<readonly AtlasMapMarker[]>(() => {
    const d = this.data();
    if (!d || d.track.length === 0) return [];
    const first = d.track[0];
    const last = d.track[d.track.length - 1];
    return [
      { lat: first[0], lon: first[1], label: `START ${d.climb.startEleM}m`, kind: 'start' },
      { lat: last[0], lon: last[1], label: `SUMMIT ${d.climb.summitEleM}m`, kind: 'summit' },
    ];
  });

  setSearch(q: string): void {
    this.searchQuery.set(q);
    this.currentPage.set(1);
  }

  setYear(yr: 'all' | number): void {
    this.selectedYear.set(yr);
    this.currentPage.set(1);
  }

  setCategory(cat: 'all' | 'singlespeed' | 'women' | 'men'): void {
    this.selectedCategory.set(cat);
    this.currentPage.set(1);
  }

  async load(routeSlug: string, climbSlug: string): Promise<void> {
    this.loading.set(true);
    this.notFound.set(false);
    this.searchQuery.set('');
    this.selectedYear.set('all');
    this.selectedCategory.set('all');
    this.currentPage.set(1);

    const detail = await this.atlasData.getClimb(routeSlug, climbSlug);
    if (!detail) {
      this.data.set(null);
      this.notFound.set(true);
      this.loading.set(false);
      return;
    }
    this.data.set(detail);
    this.loading.set(false);

    const c = detail.climb;
    const r = detail.route;
    this.seo.setMeta({
      title: `${c.name} (${c.category}) — ${r.name} Climb Profile & Times`,
      description: `${c.name} on ${r.name}: ${c.lengthKm} km, +${c.elevationGainM} m, avg ${c.avgGradePct}% (max ${c.maxGradePct}%). View elevation profile, map, and empirical rider leaderboard.`,
      urlPath: `routes/${r.routeSlug}/climbs/${c.slug}`,
      keywords: `${c.name}, ${r.name}, climb leaderboard, bikepacking elevation profile`,
      schema: {
        '@context': 'https://schema.org',
        '@type': 'Place',
        name: c.name,
        description: `${c.category} climb on ${r.name}: +${c.elevationGainM} m over ${c.lengthKm} km.`,
        url: this.seo.resolveUrl(`routes/${r.routeSlug}/climbs/${c.slug}`),
      },
    });
  }
}
