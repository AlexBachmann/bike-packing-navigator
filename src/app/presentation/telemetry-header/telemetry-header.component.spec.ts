import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TelemetryHeaderComponent } from './telemetry-header.component';

describe('TelemetryHeaderComponent', () => {
  let fixture: ComponentFixture<TelemetryHeaderComponent>;
  let component: TelemetryHeaderComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TelemetryHeaderComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    fixture = TestBed.createComponent(TelemetryHeaderComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('currentMile', 10);
    fixture.componentRef.setInput('activeRouteId', 'tour-divide-2025');
    fixture.componentRef.setInput('gpsState', {
      enabled: false,
      loading: false,
      error: null,
      latitude: null,
      longitude: null,
      previousLatitude: null,
      previousLongitude: null,
      accuracy: null,
      speed: null,
      heading: null,
      lastUpdated: null,
      projection: null
    });
    fixture.detectChanges();
  });

  it('renders simulator modal outside <header> stacking context', () => {
    component.toggleSimulatorModal();
    fixture.detectChanges();

    const header = fixture.nativeElement.querySelector('header') as HTMLElement;
    const modal = fixture.nativeElement.querySelector('[data-testid="simulator-modal"]') as HTMLElement;
    expect(header).not.toBeNull();
    expect(modal).not.toBeNull();
    expect(header.contains(modal)).toBe(false);
  });

  it('clamps simulator speed input to >= 0 and switches Power/Speed + Time dial controls', () => {
    component.onSimSpeedChange(-25);
    expect(component.simSpeedInput()).toBe(0);
    component.onSimSpeedChange(30);
    expect(component.simSpeedInput()).toBe(30);

    component.toggleSimulatorModal();
    fixture.detectChanges();

    // Default Power mode in GpsSimulatorService
    expect(fixture.nativeElement.querySelector('#sim-power-input')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="sim-timescale-value"]')?.textContent?.trim()).toBe('1x');

    (fixture.nativeElement.querySelector('[data-testid="sim-timescale-double"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.simTimeScale()).toBe(2);
    expect(fixture.nativeElement.querySelector('[data-testid="sim-timescale-value"]')?.textContent?.trim()).toBe('2x');

    (fixture.nativeElement.querySelector('[data-testid="sim-timescale-double"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.simTimeScale()).toBe(4);

    (fixture.nativeElement.querySelector('[data-testid="sim-timescale-halve"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.simTimeScale()).toBe(2);

    (fixture.nativeElement.querySelector('[data-testid="sim-mode-speed"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.simMode()).toBe('speed');
    expect(fixture.nativeElement.querySelector('#sim-speed-input')).not.toBeNull();
  });

  it('distinguishes Fixed Power vs Smart Auto vs Constant Speed in the top pill', () => {
    expect(fixture.nativeElement.textContent).toContain('150W');
    expect(fixture.nativeElement.querySelector('[data-testid="pace-window-toggle"]')).toBeNull();

    component.togglePaceMode(); // power -> smart
    fixture.detectChanges();
    const pill = fixture.nativeElement.querySelector('[data-testid="pace-mode-pill"]') as HTMLElement;
    const winBtn = fixture.nativeElement.querySelector('[data-testid="pace-window-toggle"]') as HTMLElement;
    expect(winBtn).not.toBeNull();
    expect(winBtn.textContent?.trim()).toBe('60m');
    expect(pill.textContent).toContain('~150W');
    expect(pill.textContent).toContain('BASE');

    winBtn.click();
    fixture.detectChanges();
    expect(winBtn.textContent?.trim()).toBe('30m');

    component.togglePaceMode(); // smart -> speed
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="pace-window-toggle"]')).toBeNull();
    expect(pill.textContent).toContain('mph');
  });
});
