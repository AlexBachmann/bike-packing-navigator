import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { SeoService } from '../../system';
import { FeatureDetailComponent } from './feature-detail.component';

describe('FeatureDetailComponent', () => {
  let component: FeatureDetailComponent;
  let fixture: ComponentFixture<FeatureDetailComponent>;
  let seoService: SeoService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FeatureDetailComponent],
      providers: [
        provideRouter([]),
        SeoService,
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ slug: 'eta-modeling' })),
            snapshot: {
              data: { slug: 'eta-modeling' },
              paramMap: convertToParamMap({ slug: 'eta-modeling' }),
            },
          },
        },
      ],
    }).compileComponents();

    seoService = TestBed.inject(SeoService);
    vi.spyOn(seoService, 'setMeta');

    fixture = TestBed.createComponent(FeatureDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create the feature detail component', () => {
    expect(component).toBeTruthy();
  });

  it('should load eta-modeling detail by default', () => {
    const detail = component.detail();
    expect(detail).toBeTruthy();
    expect(detail?.slug).toBe('eta-modeling');
    expect(detail?.title).toBe('Physics-Based Dynamic ETA Modeling');
    expect(detail?.equations.length).toBeGreaterThan(0);
    expect(detail?.architectureSections.length).toBe(3);
  });

  it('should update SEO meta for eta-modeling with keywords and breadcrumb schema', () => {
    expect(seoService.setMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Physics-Based Dynamic ETA Modeling',
        urlPath: 'features/eta-modeling',
        keywords: expect.stringContaining('bikepacking ETA'),
        schema: expect.objectContaining({ '@type': 'BreadcrumbList' }),
      }),
    );
  });

  it('should render breadcrumbs, SVG marker defs, field principles, and capabilities', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Home');
    expect(compiled.textContent).toContain('Features');
    expect(compiled.textContent).toContain('Physics-Based Dynamic ETA Modeling');
    expect(compiled.querySelector('[aria-current="page"]')?.textContent?.trim()).toBe(
      'Physics-Based Dynamic ETA Modeling',
    );
    expect(compiled.querySelector('marker#arrow-red')).toBeTruthy();
    expect(compiled.textContent).toContain('Engineering Breakdown');
    expect(compiled.textContent).toContain('Field Principles & Survival Logic');
    expect(compiled.textContent).toContain('Mountain Power Equilibrium');
    expect(compiled.textContent).toContain('Field Capabilities');
  });

  it('should render next and previous pillar navigation links', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(component.detail()?.nextSlug).toBe('weather-hazards');
    expect(component.detail()?.prevSlug).toBe('open-source');
    const links = compiled.querySelectorAll('a');
    const linkTexts = Array.from(links).map((l) => l.textContent?.trim());
    expect(linkTexts.some((t) => t?.includes('Trail Weather & Hazards'))).toBe(true);
  });
});
