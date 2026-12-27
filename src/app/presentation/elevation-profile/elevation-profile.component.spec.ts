import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { ClimbCardComponent } from './climb-card.component';
import { ElevationProfileChartComponent } from './elevation-profile-chart.component';
import { ElevationProfileComponent } from './elevation-profile.component';

describe('Presentation ElevationProfileComponent & Chart', () => {
  it('should guard zero-width scrub container against div-by-zero NaN', () => {
    TestBed.configureTestingModule({ imports: [ElevationProfileComponent] });
    const fixture = TestBed.createComponent(ElevationProfileComponent);
    const comp = fixture.componentInstance;
    const spy = vi.spyOn(comp.vm, 'handleScrubRatio');

    const fakeTarget = {
      getBoundingClientRect: () => ({ left: 0, width: 0, top: 0, height: 0 }),
    };
    comp.handleScrubEvent({ currentTarget: fakeTarget, clientX: 50 } as any, true);
    expect(spy).not.toHaveBeenCalled();
  });

  it('should expose role="button" and keyboard handlers on SVG pass markers', () => {
    TestBed.configureTestingModule({ imports: [ElevationProfileChartComponent] });
    const fixture: ComponentFixture<ElevationProfileChartComponent> = TestBed.createComponent(
      ElevationProfileChartComponent,
    );
    fixture.componentRef.setInput('visiblePasses', [
      {
        id: 'p1',
        name: 'Indiana Pass',
        state: 'CO',
        routeMile: 10,
        routeKm: 16.09,
        elevationMeters: 3630,
        elevationFeet: 11910,
        lat: 37.4,
        lon: -106.5,
        difficulty: 'extreme',
        notes: '',
        svgX: 200,
        svgY: 80,
      },
    ]);
    fixture.detectChanges();

    const jumpSpy = vi.fn();
    fixture.componentInstance.jumpToMile.subscribe(jumpSpy);

    const marker = fixture.nativeElement.querySelector('g[role="button"]') as SVGGElement;
    expect(marker).toBeTruthy();
    expect(marker.getAttribute('tabindex')).toBe('0');

    marker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(jumpSpy).toHaveBeenCalledWith(10);
  });

  it('should render surface strip, Clear Zoom pill, and ClimbCard metadata/buttons', () => {
    TestBed.configureTestingModule({ imports: [ElevationProfileChartComponent, ClimbCardComponent] });
    const chartFix = TestBed.createComponent(ElevationProfileChartComponent);
    chartFix.componentRef.setInput('surfaceSegments', [
      { x: 46, width: 200, color: '#64748b', label: 'Paved' },
      { x: 246, width: 300, color: '#f59e0b', label: 'Gravel' },
    ]);
    chartFix.componentRef.setInput('customWindowLabel', 'Pass X');
    chartFix.detectChanges();

    expect(chartFix.nativeElement.querySelector('[data-testid="surface-color-strip"]')).toBeTruthy();
    expect(chartFix.nativeElement.querySelector('[data-testid="surface-legend"]')).toBeTruthy();
    const clearSpy = vi.fn();
    chartFix.componentInstance.clearCustomWindow.subscribe(clearSpy);
    (chartFix.nativeElement.querySelector('[data-testid="clear-zoom-btn"]') as HTMLButtonElement).click();
    expect(clearSpy).toHaveBeenCalledTimes(1);

    const cardFix = TestBed.createComponent(ClimbCardComponent);
    cardFix.componentRef.setInput('climb', {
      id: 'c1',
      name: 'Boreas Pass',
      state: 'CO',
      startMile: 1,
      endMile: 5,
      startKm: 1.6,
      endKm: 8,
      lengthMiles: 4,
      lengthKm: 6.4,
      startElevationMeters: 2800,
      summitElevationMeters: 3500,
      startElevationFeet: 9186,
      summitElevationFeet: 11482,
      elevationGainMeters: 700,
      elevationGainFeet: 2296,
      avgGradePercent: 6.5,
      maxGradePercent: 9.0,
      isIconic: true,
      category: 'HC',
      fiets_score: 7.2,
      surface_summary: '100% gravel',
      status: 'upcoming',
      distanceToStartMiles: 1,
      distanceToStartKm: 1.6,
      distanceToSummitMiles: 5,
      distanceToSummitKm: 8,
      distanceAgoMiles: 0,
      distanceAgoKm: 0,
      climbRemainingMeters: 700,
      climbRemainingFeet: 2296,
      climbCompletedPercent: 0,
      estimatedSeconds: 1800,
      estimatedTimeFormatted: '30m',
      hikeBikeDistanceKm: 0,
      hikeBikeDistanceMiles: 0,
      hikeBikeDistanceMeters: 0,
      hikeBikeSeconds: 0,
      hikeBikeTimeFormatted: '0m',
      summitClockTimeFormatted: '2:15 PM',
    });
    cardFix.detectChanges();

    expect(cardFix.nativeElement.querySelector('[data-testid="climb-category-badge"]')?.textContent).toContain('HC');
    expect(cardFix.nativeElement.querySelector('[data-testid="climb-fiets-badge"]')?.textContent).toContain('7.2');
    expect(cardFix.nativeElement.querySelector('[data-testid="climb-surface-summary"]')?.textContent).toContain('100% gravel');
    expect(cardFix.nativeElement.querySelector('[data-testid="summit-eta-clock"]')?.textContent).toContain('2:15 PM');

    const zoomSpy = vi.fn();
    const zwoSpy = vi.fn();
    cardFix.componentInstance.zoomClimb.subscribe(zoomSpy);
    cardFix.componentInstance.exportZwo.subscribe(zwoSpy);
    (cardFix.nativeElement.querySelector('[data-testid="zoom-climb-btn"]') as HTMLButtonElement).click();
    (cardFix.nativeElement.querySelector('[data-testid="export-zwo-erg-btn"]') as HTMLButtonElement).click();
    expect(zoomSpy).toHaveBeenCalledTimes(1);
    expect(zwoSpy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'erg' }));
  });

  it('renders #1 record, dynamic chasing target, and stored personal climb performance', () => {
    TestBed.configureTestingModule({ imports: [ClimbCardComponent] });
    const fix = TestBed.createComponent(ClimbCardComponent);
    fix.componentRef.setInput('climb', {
      id: 'climb-13',
      name: 'Crossing Creek Pass (Koko Claims)',
      state: 'BC',
      startMile: 98.4,
      endMile: 103.9,
      startKm: 158.4,
      endKm: 167.3,
      lengthMiles: 5.5,
      lengthKm: 8.9,
      startElevationMeters: 1286,
      summitElevationMeters: 2046,
      startElevationFeet: 4219,
      summitElevationFeet: 6713,
      elevationGainMeters: 760,
      elevationGainFeet: 2493,
      avgGradePercent: 8.5,
      maxGradePercent: 30.8,
      isIconic: true,
      status: 'climbing',
      distanceToStartMiles: 0,
      distanceToStartKm: 0,
      distanceToSummitMiles: 3,
      distanceToSummitKm: 4.8,
      distanceAgoMiles: 0,
      distanceAgoKm: 0,
      climbRemainingMeters: 420,
      climbRemainingFeet: 1378,
      climbCompletedPercent: 45,
      estimatedSeconds: 3600,
      estimatedTimeFormatted: '1h 00m',
      hikeBikeDistanceKm: 2,
      hikeBikeDistanceMiles: 1.2,
      hikeBikeDistanceMeters: 2000,
      hikeBikeSeconds: 2400,
      hikeBikeTimeFormatted: '40m',
      challenge: {
        fastestRecord: {
          rank: 1,
          totalRanked: 703,
          durationSec: 4310,
          timeFormatted: '1:11:50',
          riderName: 'Svein Tuft',
          year: 2025,
          deltaSec: 2890,
          isRecordPace: false,
          isEstimatedRank: false
        },
        chasingTarget: {
          rank: 142,
          totalRanked: 703,
          durationSec: 7100,
          timeFormatted: '1:58:20',
          riderName: 'Jane Rider',
          year: 2024,
          deltaSec: 100,
          isRecordPace: false,
          isEstimatedRank: false
        },
        projectedTotalSeconds: 7200,
        projectedTotalFormatted: '2:00:00',
        estimatedRemainingSeconds: 3600,
        estimatedRemainingFormatted: '1:00:00',
        elapsedSeconds: 3600,
        elapsedFormatted: '1:00:00',
        projectedRank: 143,
        totalRanked: 703,
        livePaceMultiplier: 1.0
      },
      savedPerformance: {
        attemptCount: 1,
        bestAttempt: {
          climbId: 'climb-13',
          climbName: 'Crossing Creek Pass (Koko Claims)',
          routeId: 'td',
          durationSec: 6900,
          durationFormatted: '1:55:00',
          rank: 92,
          totalRanked: 703,
          percentileFaster: 87,
          avgSpeedKmh: 4.6,
          vamMetersPerHour: 397,
          completedAtMs: 1_780_000_000_000,
          paceMode: 'smart',
          estimatedWatts: 138,
          recordGapSec: 2590,
          simulated: false
        },
        latestAttempt: {
          climbId: 'climb-13',
          climbName: 'Crossing Creek Pass (Koko Claims)',
          routeId: 'td',
          durationSec: 6900,
          durationFormatted: '1:55:00',
          rank: 92,
          totalRanked: 703,
          percentileFaster: 87,
          avgSpeedKmh: 4.6,
          vamMetersPerHour: 397,
          completedAtMs: 1_780_000_000_000,
          paceMode: 'smart',
          estimatedWatts: 138,
          recordGapSec: 2590,
          simulated: false
        }
      }
    });
    fix.detectChanges();

    expect(fix.nativeElement.querySelector('[data-testid="climb-fastest-time"]')?.textContent?.trim()).toBe('1:11:50');
    expect(fix.nativeElement.querySelector('[data-testid="climb-chasing-rank"]')?.textContent).toContain('#142');
    expect(fix.nativeElement.querySelector('[data-testid="climb-chasing-time"]')?.textContent?.trim()).toBe('1:58:20');
    expect(fix.nativeElement.querySelector('[data-testid="climb-elapsed-clock"]')?.textContent).toContain('1:00:00');
    expect(fix.nativeElement.querySelector('[data-testid="climb-saved-performance"]')?.textContent).toContain('1:55:00');
    expect(fix.nativeElement.querySelector('[data-testid="climb-saved-rank"]')?.textContent).toContain('#92 of 703');
  });
});
