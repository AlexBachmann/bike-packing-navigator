import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { EtaPhysicsService } from '../../framework/physics/eta-physics.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';
import { FileIoService } from '../../system/hardware/file-io.service';
import { ElevationProfileViewModel } from './elevation-profile.viewmodel';

describe('ElevationProfileViewModel', () => {
  let downloadSpy: ReturnType<typeof vi.fn>;

  const createVm = (
    trackPoints: [number, number, number, number, number][],
    totalMiles = 10,
    surfaceIntervals: any[] = [],
    climbs: any[] = [],
  ) => {
    downloadSpy = vi.fn(() => true);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ElevationProfileViewModel,
        {
          provide: RouteDataService,
          useValue: {
            activeRouteId: signal('test-route'),
            trackPoints: signal(trackPoints),
            passes: signal([]),
            climbs: signal(climbs),
            totalDistanceMiles: totalMiles,
          },
        },
        {
          provide: SettingsService,
          useValue: {
            paceMode: signal('power'),
            riderPowerWatts: signal(180),
            avgSpeedMph: signal(10),
            totalSystemMassKg: signal(90),
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: {
            cacheVersion: signal(0),
            surfaceIntervals: signal(surfaceIntervals),
            calculateEtaSeconds: () => 3600,
            getClimbPhysicsStats: () => ({
              estimatedSeconds: 600,
              hikeBikeDistanceKm: 0,
              hikeBikeDistanceMiles: 0,
              hikeBikeDistanceMeters: 0,
              hikeBikeSeconds: 0,
            }),
          },
        },
        {
          provide: WeatherService,
          useValue: { getClimbForecast: () => null },
        },
        {
          provide: FileIoService,
          useValue: { downloadTextFile: downloadSpy },
        },
      ],
    });
    return TestBed.inject(ElevationProfileViewModel);
  };

  it('should return 0m (not fake 1400m) when track is empty', () => {
    const vm = createVm([], 0);
    expect(vm.currentRiderEle()).toEqual({ meters: 0, feet: 0 });
    expect(vm.chartStats().gainMeters).toBe(0);
  });

  it('should linearly interpolate currentRiderEle between track points', () => {
    const vm = createVm([
      [45, -110, 1000, 0, 0],
      [45.1, -110, 2000, 16.09344, 10],
    ]);
    vm.currentMile.set(2.5);
    expect(vm.currentRiderEle().meters).toBe(1250);
  });

  it('should compute true un-downsampled elevation gain in chartStats', () => {
    // 1000 sawtooth points (500 up-steps of +10m = 5000m gain). Downsampled to ~250 loses oscillations!
    const pts: [number, number, number, number, number][] = [];
    for (let i = 0; i < 1000; i++) {
      const ele = i % 2 === 0 ? 1000 : 1010;
      const mi = i * 0.01;
      pts.push([45, -110, ele, mi * 1.609344, mi]);
    }
    const vm = createVm(pts, 10);
    vm.zoomMode.set('full');
    expect(vm.chartPoints().length).toBeLessThan(pts.length);
    expect(vm.chartStats().gainMeters).toBe(5000);
  });

  it('should avoid fake grade spikes on duplicate points and deduplicate gradient stops', () => {
    const vm = createVm([
      [45, -110, 1000, 0, 0],
      [45, -110, 1050, 0, 0], // duplicate mile/km with jump
      [45.01, -110, 1060, 1.609344, 1.0],
      [45.02, -110, 1070, 3.218688, 2.0],
    ], 2);
    vm.zoomMode.set('full');
    expect(vm.chartPoints()[0].gradePercent).toBe(0);
    expect(vm.gradientStops().length).toBeLessThanOrEqual(vm.chartPoints().length);
  });

  it('should ignore NaN and non-finite scrub ratios safely', () => {
    const vm = createVm([
      [45, -110, 1000, 0, 0],
      [45.1, -110, 1200, 1.609344, 1],
    ], 1);
    vm.handleScrubRatio(NaN, true);
    expect(vm.scrubData()).toBeNull();
    vm.handleScrubRatio(Infinity, true);
    expect(vm.scrubData()).toBeNull();

    vm.handleScrubRatio(0.5, true);
    expect(vm.scrubData()).toBeTruthy();
    expect(vm.isPinned()).toBe(true);
  });

  it('should map surface strip segments, zoom to climb window, compute summitClockTimeFormatted, and export Zwift .zwo', () => {
    const climb = {
      id: 'c1',
      name: 'Cottonwood Pass',
      state: 'CO',
      startMile: 2,
      endMile: 6,
      startKm: 3.22,
      endKm: 9.66,
      lengthMiles: 4,
      lengthKm: 6.44,
      startElevationMeters: 2500,
      summitElevationMeters: 3000,
      startElevationFeet: 8202,
      summitElevationFeet: 9842,
      elevationGainMeters: 500,
      elevationGainFeet: 1640,
      avgGradePercent: 7.7,
      maxGradePercent: 11.2,
      isIconic: true,
      category: 'Cat 1',
      fiets_score: 5.4,
      surface_summary: '80% gravel, 20% paved',
    };
    const vm = createVm(
      [
        [38.8, -106.4, 2400, 0, 0],
        [38.8, -106.45, 2500, 3.22, 2],
        [38.8, -106.5, 3000, 9.66, 6],
        [38.8, -106.55, 2800, 16.09, 10],
      ],
      10,
      [
        [0, 5, 'primary', 'asphalt', 'grade1'],
        [5, 16, 'track', 'gravel', 'grade2'],
      ],
      [climb],
    );

    vm.zoomMode.set('full');
    const strips = vm.surfaceStripSegments();
    expect(strips.length).toBeGreaterThanOrEqual(2);
    expect(strips[0].label).toBe('Paved');
    expect(strips[1].label).toBe('Gravel');

    vm.zoomToClimb(climb);
    expect(vm.customWindow()?.label).toBe('Cottonwood Pass');
    expect(vm.activeWindow().start).toBeLessThanOrEqual(2);
    expect(vm.activeWindow().end).toBeGreaterThanOrEqual(6);

    vm.clearCustomWindow();
    expect(vm.customWindow()).toBeNull();

    const withStatus = vm.climbsWithStatus();
    expect(withStatus[0].summitClockTimeFormatted).toBeTruthy();

    const ergXml = vm.exportClimbZwift(climb, 'erg');
    expect(ergXml).toContain('<workout_file>');
    expect(ergXml).toContain('<SteadyState');
    expect(downloadSpy).toHaveBeenCalledWith('cottonwood-pass-erg.zwo', ergXml, 'application/xml');

    const freeXml = vm.exportClimbZwift(climb, 'freeride');
    expect(freeXml).toContain('<FreeRide');
  });
});
