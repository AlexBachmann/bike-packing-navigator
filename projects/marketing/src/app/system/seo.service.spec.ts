import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { SITE_CONFIG } from '../data';
import { SeoService } from './seo.service';

describe('SeoService', () => {
  let service: SeoService;
  let titleService: Title;
  let metaService: Meta;
  let doc: Document;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [SeoService, Title, Meta],
    });
    service = TestBed.inject(SeoService);
    titleService = TestBed.inject(Title);
    metaService = TestBed.inject(Meta);
    doc = TestBed.inject(DOCUMENT);
  });

  afterEach(() => {
    doc.head.querySelector('link[rel="canonical"]')?.remove();
    doc.head.querySelector('script[data-seo-managed="true"]')?.remove();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should set title, meta tags, canonical link, and og/twitter alt tags', () => {
    service.setMeta({
      title: 'Physics ETA Modeling',
      description: 'Newtonian cycling physics for bikepacking.',
      urlPath: 'features/eta-modeling',
      keywords: 'bikepacking, physics',
      imageAlt: 'Live Ride Cockpit telemetry',
    });

    expect(titleService.getTitle()).toBe('Physics ETA Modeling | Bikepack Navigator');
    expect(metaService.getTag('name="description"')?.content).toBe(
      'Newtonian cycling physics for bikepacking.',
    );
    expect(metaService.getTag('name="keywords"')?.content).toBe('bikepacking, physics');
    expect(metaService.getTag('property="og:site_name"')?.content).toBe(SITE_CONFIG.brandName);
    expect(metaService.getTag('property="og:title"')?.content).toBe(
      'Physics ETA Modeling | Bikepack Navigator',
    );
    expect(metaService.getTag('property="og:url"')?.content).toBe(
      'https://alexbachmann.github.io/bike-packing-navigator/welcome/features/eta-modeling',
    );
    expect(metaService.getTag('property="og:image:alt"')?.content).toBe(
      'Live Ride Cockpit telemetry',
    );
    expect(metaService.getTag('name="twitter:card"')?.content).toBe('summary_large_image');
    expect(metaService.getTag('name="twitter:image:alt"')?.content).toBe(
      'Live Ride Cockpit telemetry',
    );

    const canonical = doc.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    expect(canonical?.href).toBe(
      'https://alexbachmann.github.io/bike-packing-navigator/welcome/features/eta-modeling',
    );
  });

  it('should use default image, default alt, and root url when optional fields are omitted', () => {
    service.setMeta({
      title: 'Home',
      description: 'Backcountry Copilot',
    });

    expect(metaService.getTag('property="og:url"')?.content).toBe(SITE_CONFIG.baseUrl);
    expect(metaService.getTag('property="og:image"')?.content).toContain('og-preview.jpg');
    expect(metaService.getTag('property="og:image:alt"')?.content).toBe(
      SITE_CONFIG.defaultImageAlt,
    );
    expect(
      (doc.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null)?.href,
    ).toBe(SITE_CONFIG.baseUrl);
  });

  it('should remove stale keywords when subsequent route omits keywords', () => {
    service.setMeta({
      title: 'With Keywords',
      description: 'First page',
      keywords: 'tour divide, gravel',
    });
    expect(metaService.getTag('name="keywords"')?.content).toBe('tour divide, gravel');

    service.setMeta({
      title: 'Without Keywords',
      description: 'Second page',
    });
    expect(metaService.getTag('name="keywords"')).toBeNull();
  });

  it('should update canonical link in place instead of duplicating it', () => {
    service.setMeta({ title: 'A', description: 'Desc A', urlPath: '/features/eta-modeling' });
    service.setMeta({ title: 'B', description: 'Desc B', urlPath: 'features/waypoint-water' });

    const canonicals = doc.head.querySelectorAll('link[rel="canonical"]');
    expect(canonicals.length).toBe(1);
    expect((canonicals[0] as HTMLLinkElement).href).toBe(
      'https://alexbachmann.github.io/bike-packing-navigator/welcome/features/waypoint-water',
    );
  });

  it('should manage JSON-LD structured data safely and clean it up when omitted', () => {
    service.setMeta({
      title: 'Feature',
      description: 'Feature desc',
      schema: { '@context': 'https://schema.org', '@type': 'TechArticle', headline: 'Test' },
    });

    const script = doc.head.querySelector(
      'script[data-seo-managed="true"]',
    ) as HTMLScriptElement | null;
    expect(script).toBeTruthy();
    expect(script?.type).toBe('application/ld+json');
    expect(JSON.parse(script?.textContent ?? '{}')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: 'Test',
    });

    service.setMeta({ title: 'Home', description: 'No schema' });
    expect(doc.head.querySelector('script[data-seo-managed="true"]')).toBeNull();
  });
});
