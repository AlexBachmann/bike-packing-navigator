import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { baseHrefInterceptor, resolveBaseHref } from './base-href.interceptor';

describe('system baseHrefInterceptor & resolveBaseHref', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let originalBase: HTMLBaseElement | null;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([baseHrefInterceptor])),
        provideHttpClientTesting()
      ]
    });

    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
    originalBase = document.querySelector('base');
    if (!originalBase) {
      originalBase = document.createElement('base');
      document.head.appendChild(originalBase);
    }
  });

  afterEach(() => {
    httpTesting.verify();
    originalBase?.setAttribute('href', '/');
  });

  it('does not misdetect sibling paths sharing the base prefix', () => {
    originalBase?.setAttribute('href', '/bike-packing-navigator/');
    expect(resolveBaseHref('/bike-packing-navigator-other/data.json')).toBe(
      '/bike-packing-navigator/bike-packing-navigator-other/data.json'
    );
    expect(resolveBaseHref('/bike-packing-navigator')).toBe('/bike-packing-navigator');
    expect(resolveBaseHref('/bike-packing-navigator/data/routes.json')).toBe(
      '/bike-packing-navigator/data/routes.json'
    );
  });

  it('prefixes /data2 and /assets paths correctly without trailing slash confusion', () => {
    originalBase?.setAttribute('href', '/data');
    expect(resolveBaseHref('/data2/file.json')).toBe('/data/data2/file.json');
    expect(resolveBaseHref('/data/file.json')).toBe('/data/file.json');
    expect(resolveBaseHref('/data')).toBe('/data');
  });

  it('preserves absolute, blob, and data URLs', () => {
    originalBase?.setAttribute('href', '/bike-packing-navigator/');
    expect(resolveBaseHref('https://example.com/a.json')).toBe('https://example.com/a.json');
    expect(resolveBaseHref('pmtiles://tour-divide-2025')).toBe('pmtiles://tour-divide-2025');
    expect(resolveBaseHref('blob:http://localhost/123')).toBe('blob:http://localhost/123');
    expect(resolveBaseHref('data:text/plain,hi')).toBe('data:text/plain,hi');
  });

  it('rewrites /data/ and /assets/ HTTP requests under non-root base href', () => {
    originalBase?.setAttribute('href', '/bike-packing-navigator/');

    http.get('/data/routes.json').subscribe();
    httpTesting.expectOne('/bike-packing-navigator/data/routes.json').flush({});

    http.get('/assets/fonts/a.pbf').subscribe();
    httpTesting.expectOne('/bike-packing-navigator/assets/fonts/a.pbf').flush({});

    http.get('/data2/other.json').subscribe();
    httpTesting.expectOne('/data2/other.json').flush({});
  });
});
