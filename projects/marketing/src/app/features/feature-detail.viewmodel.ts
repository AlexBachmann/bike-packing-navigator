import { Injectable, inject } from '@angular/core';
import {
  DEFAULT_FEATURE_SLUG,
  FEATURE_DETAILS,
  FeaturePillarDetail,
  SITE_CONFIG,
} from '../data';
import { SeoService } from '../system';

export function truncateAtWordBoundary(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  const sliced = trimmed.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  const boundary = lastSpace > maxLength * 0.5 ? sliced.slice(0, lastSpace) : sliced;
  return `${boundary.replace(/[.,;:\s-]+$/, '')}...`;
}

@Injectable({
  providedIn: 'root',
})
export class FeatureDetailViewModel {
  private readonly seoService = inject(SeoService);

  readonly pwaUrl = SITE_CONFIG.pwaUrl;

  resolveDetail(slug?: string | null): FeaturePillarDetail {
    if (slug && Object.prototype.hasOwnProperty.call(FEATURE_DETAILS, slug)) {
      return FEATURE_DETAILS[slug];
    }
    return FEATURE_DETAILS[DEFAULT_FEATURE_SLUG];
  }

  applySeo(detail: FeaturePillarDetail): void {
    const pageUrl = `${SITE_CONFIG.baseUrl}features/${detail.slug}`;
    const summaryExcerpt = truncateAtWordBoundary(detail.summary, 140);

    this.seoService.setMeta({
      title: detail.title,
      description: `${detail.tagline} ${summaryExcerpt}`,
      urlPath: `features/${detail.slug}`,
      imageUrl: `${SITE_CONFIG.baseUrl}${detail.desktopImg}`,
      imageAlt: detail.imgAlt,
      keywords: detail.keywords,
      schema: {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: SITE_CONFIG.brandName,
            item: SITE_CONFIG.baseUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: detail.title,
            item: pageUrl,
          },
        ],
      },
    });
  }
}
