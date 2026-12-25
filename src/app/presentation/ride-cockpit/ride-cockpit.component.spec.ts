import { TestBed } from '@angular/core/testing';
import { RideSpeedometerComponent } from './ride-speedometer.component';
import { RideSimulatorModalComponent } from './ride-simulator-modal.component';
import { RideOffCourseBannerComponent } from './ride-off-course-banner.component';
import { RideClimbMiniWidgetComponent } from './ride-climb-mini-widget.component';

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
});
