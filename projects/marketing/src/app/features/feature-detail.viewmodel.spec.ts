import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { FEATURE_SLUGS } from '../data';
import { SeoService } from '../system';
import { FeatureDetailViewModel, truncateAtWordBoundary } from './feature-detail.viewmodel';

describe('FeatureDetailViewModel', () => {
  let vm: FeatureDetailViewModel;
  let seoService: SeoService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [FeatureDetailViewModel, SeoService],
    });
    seoService = TestBed.inject(SeoService);
    vi.spyOn(seoService, 'setMeta');
    vm = TestBed.inject(FeatureDetailViewModel);
  });

  it('should resolve all 7 known feature slugs', () => {
    expect(FEATURE_SLUGS.length).toBe(7);
    for (const slug of FEATURE_SLUGS) {
      expect(vm.resolveDetail(slug).slug).toBe(slug);
    }
  });

  it('should safely fall back to eta-modeling for unknown or prototype slugs', () => {
    expect(vm.resolveDetail(undefined).slug).toBe('eta-modeling');
    expect(vm.resolveDetail(null).slug).toBe('eta-modeling');
    expect(vm.resolveDetail('does-not-exist').slug).toBe('eta-modeling');
    expect(vm.resolveDetail('toString').slug).toBe('eta-modeling');
    expect(vm.resolveDetail('constructor').slug).toBe('eta-modeling');
  });

  it('should truncate text cleanly at a word boundary', () => {
    expect(truncateAtWordBoundary('Short sentence.', 50)).toBe('Short sentence.');
    const result = truncateAtWordBoundary(
      'Traditional GPS cycling units assume flat asphalt and constant speeds',
      25,
    );
    expect(result).toBe('Traditional GPS cycling...');
  });

  it('should apply full SEO metadata including keywords, imageAlt, and breadcrumb schema', () => {
    const detail = vm.resolveDetail('waypoint-water');
    vm.applySeo(detail);

    expect(seoService.setMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        title: detail.title,
        urlPath: 'features/waypoint-water',
        imageAlt: detail.imgAlt,
        keywords: detail.keywords,
        schema: expect.objectContaining({
          '@type': 'BreadcrumbList',
        }),
      }),
    );
  });
});
