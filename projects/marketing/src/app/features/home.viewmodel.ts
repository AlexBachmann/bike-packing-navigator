import { Injectable, computed, inject, signal } from '@angular/core';
import {
  AtlasRouteCard,
  COMPARISON_ROWS,
  ComparisonRow,
  FEATURE_PILLARS,
  FeaturePillarItem,
  HERO_SLIDES,
  HeroSlideItem,
  SHOWCASE_VIEWS,
  SITE_CONFIG,
  ShowcaseDeviceMode,
  ShowcaseView,
} from '../data';
import { AtlasDataService, SeoService } from '../system';

@Injectable()
export class HomeViewModel {
  private readonly seoService = inject(SeoService);
  private readonly atlasData = inject(AtlasDataService);

  readonly pwaUrl = SITE_CONFIG.pwaUrl;
  readonly githubUrl = SITE_CONFIG.githubUrl;
  readonly heroSlides: readonly HeroSlideItem[] = HERO_SLIDES;
  readonly showcaseViews: readonly ShowcaseView[] = SHOWCASE_VIEWS;
  readonly pillars: readonly FeaturePillarItem[] = FEATURE_PILLARS;
  readonly comparisonRows: readonly ComparisonRow[] = COMPARISON_ROWS;

  readonly activeHeroIndex = signal(0);
  readonly activeHeroSlide = computed(
    () => this.heroSlides[this.activeHeroIndex()] ?? this.heroSlides[0],
  );

  readonly routes = signal<readonly AtlasRouteCard[]>([]);
  readonly totalClimbs = signal(0);
  readonly totalTowns = signal(0);

  readonly activeShowcaseIndex = signal(0);
  readonly showcaseDevice = signal<ShowcaseDeviceMode>('desktop');
  readonly activeShowcaseView = computed(
    () => this.showcaseViews[this.activeShowcaseIndex()] ?? this.showcaseViews[0],
  );

  applySeo(): void {
    this.seoService.setMeta({
      title: 'The Autonomous Backcountry Copilot & Route Atlas',
      description:
        "When you're 40 miles past cell service, hope is not a navigation strategy. Free turn-by-turn offline navigation, researched waypoints, empirical ETAs, resupply planning, and 7 curated bikepacking route atlases under MIT license.",
      urlPath: '',
      keywords: SITE_CONFIG.homeKeywords,
    });
  }

  async loadAtlasIndex(): Promise<void> {
    const idx = await this.atlasData.getIndex();
    if (!idx) return;
    this.routes.set(idx.routes);
    this.totalClimbs.set(idx.totalClimbs);
    this.totalTowns.set(idx.totalTowns);
  }

  selectHeroSlide(index: number): void {
    const len = this.heroSlides.length;
    if (len === 0) return;
    const wrapped = ((index % len) + len) % len;
    this.activeHeroIndex.set(wrapped);
  }

  nextHeroSlide(): void {
    this.selectHeroSlide(this.activeHeroIndex() + 1);
  }

  prevHeroSlide(): void {
    this.selectHeroSlide(this.activeHeroIndex() - 1);
  }

  selectShowcaseTab(index: number): void {
    if (index >= 0 && index < this.showcaseViews.length) {
      this.activeShowcaseIndex.set(index);
    }
  }

  setShowcaseDevice(mode: ShowcaseDeviceMode): void {
    this.showcaseDevice.set(mode);
  }
}
