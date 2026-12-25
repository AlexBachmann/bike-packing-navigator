import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { SeoService } from '../../system';
import { HomeComponent } from './home.component';

describe('HomeComponent', () => {
  let component: HomeComponent;
  let fixture: ComponentFixture<HomeComponent>;
  let seoService: SeoService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HomeComponent],
      providers: [provideRouter([]), SeoService],
    }).compileComponents();

    seoService = TestBed.inject(SeoService);
    vi.spyOn(seoService, 'setMeta');

    fixture = TestBed.createComponent(HomeComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create the home component', () => {
    expect(component).toBeTruthy();
  });

  it('should call setMeta on init with home page title and description', () => {
    expect(seoService.setMeta).toHaveBeenCalled();
  });

  it('should render the dynamic headline and punchy subhook', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('The Autonomous');
    expect(compiled.textContent).toContain('Backcountry Copilot');
    expect(compiled.textContent).toContain(
      "When you're 40 miles past cell service, hope is not a navigation strategy",
    );
  });

  it('should render primary CTA buttons linking to the PWA', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const pwaLinks = compiled.querySelectorAll('a[href="/bike-packing-navigator/"]');
    expect(pwaLinks.length).toBeGreaterThanOrEqual(2);
  });

  it('should have 5 core views in the interactive media showcase', () => {
    expect(component.vm.showcaseViews.length).toBe(5);
    expect(component.vm.showcaseViews.map((v) => v.name)).toEqual([
      'Live Ride Cockpit',
      'Elevation & Climb Weather',
      'Resupply & Nutrition',
      'Vector Map & Offline Cache',
      'Waypoint & Water Filters',
    ]);
  });

  it('should render only the active showcase tab panel and update aria attributes', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelectorAll('#showcase [role="tabpanel"]').length).toBe(1);
    expect(compiled.querySelector('#showcase-panel-cockpit')).toBeTruthy();

    component.vm.selectShowcaseTab(2);
    fixture.detectChanges();
    expect(component.vm.activeShowcaseIndex()).toBe(2);
    expect(compiled.querySelectorAll('#showcase [role="tabpanel"]').length).toBe(1);
    expect(compiled.querySelector('#showcase-panel-resupply')).toBeTruthy();
    expect(
      compiled.querySelector('#showcase-tab-resupply')?.getAttribute('aria-selected'),
    ).toBe('true');

    expect(component.vm.showcaseDevice()).toBe('desktop');
    component.vm.setShowcaseDevice('mobile');
    fixture.detectChanges();
    expect(component.vm.showcaseDevice()).toBe('mobile');
  });

  it('should render the 4-slide hero feature slider and switch slides', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(component.vm.heroSlides.length).toBe(4);
    expect(compiled.querySelector('#hero-panel-navigation')).toBeTruthy();
    component.vm.selectHeroSlide(1);
    fixture.detectChanges();
    expect(compiled.querySelector('#hero-panel-waypoints')).toBeTruthy();
    expect(compiled.querySelector('#hero-tab-waypoints')?.getAttribute('aria-selected')).toBe('true');
  });

  it('should render all 7 feature pillars with athlete survival advantages', () => {
    expect(component.vm.pillars.length).toBe(7);
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain(
      'The 7 Survival Advantages of Autonomous Trail Intelligence',
    );
    expect(compiled.textContent).toContain('Physics-Based Dynamic ETA Modeling');
    expect(compiled.textContent).toContain('single grocery store closes at 7 PM');
    expect(compiled.textContent).toContain('Predictive Trail Weather & Hazard Intelligence');
    expect(compiled.textContent).toContain('Resupply & Nutrition Intelligence');
    expect(compiled.textContent).toContain('Enriched Waypoint & Water Intelligence');
    expect(compiled.textContent).toContain('Climb & Pass Analytics');
    expect(compiled.textContent).toContain('Offline Vector Cartography & Navigation');
    expect(compiled.textContent).toContain('Open-Source Philosophy & Community Trust');
  });

  it('should render the target personas comparison', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Self-Supported Ultra-Racers');
    expect(compiled.textContent).toContain('Recreational Wilderness Bikepackers');
  });

  it('should render an accessible head-to-head comparison matrix', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const table = compiled.querySelector('table');
    expect(table).toBeTruthy();
    expect(table?.querySelector('caption')).toBeTruthy();
    expect(table?.querySelectorAll('th[scope="col"]').length).toBe(6);
    expect(table?.querySelectorAll('th[scope="row"]').length).toBe(8);
    expect(compiled.textContent).toContain('Strava');
    expect(compiled.textContent).toContain('Komoot');
    expect(compiled.textContent).toContain('RideWithGPS');
    expect(compiled.textContent).toContain('Garmin Edge');
    expect(component.vm.comparisonRows.length).toBeGreaterThanOrEqual(7);
  });

  it('should align privacy and capability copy without stale zero-telemetry claims', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const text = compiled.textContent ?? '';
    expect(text.toLowerCase()).not.toContain('zero telemetry');
    expect(text.toLowerCase()).not.toContain('zero tracking');
    expect(text).toContain('Opt-Out Broad Analytics');
    expect(text).toContain('7-day Open-Meteo');
    expect(text).toContain('Zwift .zwo');
    expect(text).toContain('opening_hours');
  });
});
