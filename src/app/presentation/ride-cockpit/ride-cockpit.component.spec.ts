import { TestBed } from '@angular/core/testing';
import { RideSpeedometerComponent } from './ride-speedometer.component';
import { RideSimulatorModalComponent } from './ride-simulator-modal.component';
import { RideOffCourseBannerComponent } from './ride-off-course-banner.component';
import { RideClimbMiniWidgetComponent } from './ride-climb-mini-widget.component';
import { RideTurnGuidanceBannerComponent } from './ride-turn-guidance-banner.component';
import { RouteMapControlsComponent } from '../route-map/route-map-controls.component';

describe('presentation ride-cockpit child components', () => {
  it('emits toggleSimulator once on click without redundant keydown handlers', () => {
    TestBed.configureTestingModule({ imports: [RideSpeedometerComponent] });
    const fixture = TestBed.createComponent(RideSpeedometerComponent);
    fixture.componentRef.setInput('speedValue', '18');
    fixture.componentRef.setInput('speedUnit', 'km/h');
    fixture.detectChanges();

    const emitted = vi.fn();
    fixture.componentInstance.toggleSimulator.subscribe(emitted);

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    btn.click();
    expect(emitted).toHaveBeenCalledTimes(1);

    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(emitted).toHaveBeenCalledTimes(1);
  });

  it('clamps simulator speed >= 0, exposes dialog a11y + label, and closes on Escape', () => {
    TestBed.configureTestingModule({ imports: [RideSimulatorModalComponent] });
    const fixture = TestBed.createComponent(RideSimulatorModalComponent);
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('speed', 15);
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    const input: HTMLInputElement = fixture.nativeElement.querySelector('#sim-speed-input');
    const label: HTMLLabelElement = fixture.nativeElement.querySelector('label[for="sim-speed-input"]');
    expect(input.getAttribute('min')).toBe('0');
    expect(label).not.toBeNull();

    const speedSpy = vi.fn();
    fixture.componentInstance.speedChange.subscribe(speedSpy);
    fixture.componentInstance.onAdjustSpeed(-25);
    expect(speedSpy).toHaveBeenCalledWith(0);

    const closeSpy = vi.fn();
    fixture.componentInstance.toggleOpen.subscribe(closeSpy);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('supports Speed/Power switcher, Power inputs, and logarithmic Time Speed dial (1x/2x/4x...)', () => {
    TestBed.configureTestingModule({ imports: [RideSimulatorModalComponent] });
    const fixture = TestBed.createComponent(RideSimulatorModalComponent);
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('mode', 'power');
    fixture.componentRef.setInput('powerWatts', 150);
    fixture.componentRef.setInput('timeScale', 1);
    fixture.componentRef.setInput('previewSpeedKph', 7.4);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('#sim-power-input')).not.toBeNull();
    expect(el.querySelector('#sim-speed-input')).toBeNull();
    expect(el.querySelector('[data-testid="sim-power-preview-speed"]')?.textContent).toContain('7.4 km/h');
    expect(el.querySelector('[data-testid="sim-timescale-value"]')?.textContent?.trim()).toBe('1x');

    const halveBtn = el.querySelector('[data-testid="sim-timescale-halve"]') as HTMLButtonElement;
    const doubleBtn = el.querySelector('[data-testid="sim-timescale-double"]') as HTMLButtonElement;
    expect(halveBtn.disabled).toBe(true);

    const scaleSpy = vi.fn();
    const powerSpy = vi.fn();
    const modeSpy = vi.fn();
    fixture.componentInstance.timeScaleChange.subscribe(scaleSpy);
    fixture.componentInstance.powerChange.subscribe(powerSpy);
    fixture.componentInstance.modeChange.subscribe(modeSpy);

    doubleBtn.click(); // 1 -> 2
    expect(scaleSpy).toHaveBeenCalledWith(2);

    fixture.componentRef.setInput('timeScale', 4);
    fixture.detectChanges();
    expect(halveBtn.disabled).toBe(false);
    doubleBtn.click(); // 4 -> 8
    expect(scaleSpy).toHaveBeenCalledWith(8);
    halveBtn.click(); // 4 -> 2
    expect(scaleSpy).toHaveBeenCalledWith(2);

    (el.querySelector('[data-testid="sim-power-plus-50"]') as HTMLButtonElement).click();
    expect(powerSpy).toHaveBeenCalledWith(200);

    (el.querySelector('[data-testid="sim-mode-speed"]') as HTMLButtonElement).click();
    expect(modeSpy).toHaveBeenCalledWith('speed');
  });

  it('marks decorative SVG aria-hidden in off-course banner and avoids preserveAspectRatio="none" in climb widget', () => {
    TestBed.configureTestingModule({
      imports: [RideOffCourseBannerComponent, RideClimbMiniWidgetComponent]
    });

    const offFixture = TestBed.createComponent(RideOffCourseBannerComponent);
    offFixture.componentRef.setInput('offCourseStatus', {
      isOffCourse: true,
      distanceMeters: 50,
      displayText: 'Off Route: 50 m',
      returnBearingDeg: 90
    });
    offFixture.detectChanges();
    expect(offFixture.nativeElement.querySelector('svg').getAttribute('aria-hidden')).toBe('true');

    const climbFixture = TestBed.createComponent(RideClimbMiniWidgetComponent);
    climbFixture.componentRef.setInput('climbStatus', {
      climbId: 'c1',
      name: 'Pass',
      remainingMiles: 1,
      remainingKm: 1.6,
      remainingFormatted: '1.6 km',
      gradePercent: 7.5,
      progressPercent: 50,
      miniProfile: {
        linePathD: 'M 0 30 L 100 5',
        areaPathD: 'M 0 30 L 100 5 L 100 36 L 0 36 Z',
        startPoint: { x: 0, y: 30 },
        endPoint: { x: 100, y: 5 },
        summitPoint: { x: 100, y: 5 },
        riderDot: { x: 50, y: 17.5 },
        gradientStops: [{ offset: '0%', color: '#10b981' }],
        width: 100
      }
    });
    climbFixture.detectChanges();
    expect(climbFixture.nativeElement.querySelector('svg').getAttribute('preserveAspectRatio')).not.toBe('none');
  });

  it('renders branchCount junction badge when branchCount >= 3 and hides otherwise', () => {
    TestBed.configureTestingModule({ imports: [RideTurnGuidanceBannerComponent] });
    const fixture = TestBed.createComponent(RideTurnGuidanceBannerComponent);

    fixture.componentRef.setInput('turnCue', {
      direction: 'right',
      distanceMeters: 200,
      displayText: 'Right in 200 m',
      branchCount: 4
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="turn-branch-badge"]')?.textContent).toContain('4-way');

    fixture.componentRef.setInput('turnCue', {
      direction: 'left',
      distanceMeters: 150,
      displayText: 'Left in 150 m',
      branchCount: 2
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="turn-branch-badge"]')).toBeNull();
  });

  it('emits corridor, color mode, and GPX export events from RouteMapControlsComponent', () => {
    TestBed.configureTestingModule({ imports: [RouteMapControlsComponent] });
    const fixture = TestBed.createComponent(RouteMapControlsComponent);
    fixture.componentRef.setInput('showCorridor', true);
    fixture.componentRef.setInput('routeColorMode', 'surface');
    fixture.detectChanges();

    const corridorSpy = vi.fn();
    const colorSpy = vi.fn();
    const exportSpy = vi.fn();
    fixture.componentInstance.toggleCorridor.subscribe(corridorSpy);
    fixture.componentInstance.cycleColorMode.subscribe(colorSpy);
    fixture.componentInstance.exportGpx.subscribe(exportSpy);

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[data-testid="toggle-corridor-btn"]') as HTMLButtonElement).click();
    (el.querySelector('[data-testid="route-color-mode-btn"]') as HTMLButtonElement).click();
    (el.querySelector('[data-testid="export-route-gpx-btn"]') as HTMLButtonElement).click();

    expect(el.querySelector('[data-testid="route-color-mode-btn"]')?.textContent?.trim()).toBe('SRF');
    expect(corridorSpy).toHaveBeenCalledTimes(1);
    expect(colorSpy).toHaveBeenCalledTimes(1);
    expect(exportSpy).toHaveBeenCalledTimes(1);
  });
});
