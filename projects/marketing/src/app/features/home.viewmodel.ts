import { Injectable, computed, inject, signal } from '@angular/core';
import {
  COMPARISON_ROWS,
  ComparisonRow,
  FEATURE_PILLARS,
  FeaturePillarItem,
  SHOWCASE_VIEWS,
  SITE_CONFIG,
  ShowcaseDeviceMode,
  ShowcaseView,
} from '../data';
import { SeoService } from '../system';

@Injectable()
export class HomeViewModel {
  private readonly seoService = inject(SeoService);

  readonly pwaUrl = SITE_CONFIG.pwaUrl;
  readonly githubUrl = SITE_CONFIG.githubUrl;
  readonly showcaseViews: readonly ShowcaseView[] = SHOWCASE_VIEWS;
  readonly pillars: readonly FeaturePillarItem[] = FEATURE_PILLARS;
  readonly comparisonRows: readonly ComparisonRow[] = COMPARISON_ROWS;

  readonly activeShowcaseIndex = signal(0);
  readonly showcaseDevice = signal<ShowcaseDeviceMode>('desktop');
  readonly activeShowcaseView = computed(
    () => this.showcaseViews[this.activeShowcaseIndex()] ?? this.showcaseViews[0],
  );

  applySeo(): void {
    this.seoService.setMeta({
      title: 'The Autonomous Backcountry Copilot',
      description:
        "When you're 40 miles past cell service, hope is not a navigation strategy. Physics-based arrival times, trajectory weather hazards, 4-tier water intelligence, and 100% offline vector mapping under MIT license.",
      urlPath: '',
      keywords: SITE_CONFIG.homeKeywords,
    });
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
