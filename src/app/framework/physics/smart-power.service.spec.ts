import { TestBed } from '@angular/core/testing';
import { RiderTelemetryService } from '../navigation/rider-telemetry.service';
import { SettingsService } from '../settings/settings.service';
import { EtaPhysicsService } from './eta-physics.service';
import { SmartPowerService } from './smart-power.service';
import { TerrainProfileService } from './terrain-profile.service';

const DEG_LAT_PER_KM = 1 / 111.195;

describe('Framework SmartPowerService integration', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('computes fatigued wattage from 15s telemetry and applies it cleanly to Smart Mode ETAs', async () => {
    const settings = TestBed.inject(SettingsService);
    const terrain = TestBed.inject(TerrainProfileService);
    const telemetry = TestBed.inject(RiderTelemetryService);
    const smartPower = TestBed.inject(SmartPowerService);
    const eta = TestBed.inject(EtaPhysicsService);

    settings.setRiderWeight(75);
    settings.setBikeWeight(15);
    settings.setWaterCapacity(0); // total 90kg
    settings.setPower(180); // manual fixed baseline 180W
    settings.setSelectedRouteKey('td');
    settings.setPaceCalibrationFactor(0.75); // must NOT be double-applied in smart mode!

    // 40 km flat asphalt route
    terrain.setTrackPoints([
      [45.0, -110.0, 1000, 0, 0],
      [45.0 + 40 * DEG_LAT_PER_KM, -110.0, 1000, 40, 24.8548]
    ]);
    terrain.setSurfaceIntervals([[0, 40, 'secondary', 'asphalt', 'grade1']]);

    // Record 30 minutes of slower/fatigued 17 km/h riding (~65-80W on smooth asphalt)
    const now = 1_780_000_000_000;
    const speedKmh = 17.0;
    for (let i = 0; i <= 120; i++) {
      const ts = now - (30 * 60 - i * 15) * 1000;
      const km = speedKmh * ((i * 15) / 3600);
      await telemetry.recordFix({
        lat: 45.0 + km * DEG_LAT_PER_KM,
        lon: -110.0,
        gpsEleM: 1000,
        accuracyM: 6,
        speedKph: speedKmh,
        routeId: 'td',
        routeKm: km,
        timestamp: ts
      });
    }

    smartPower.recompute(now);

    const est = settings.smartPowerEstimate();
    expect(est.usingFallback).toBe(false);
    expect(est.confidence).not.toBe('insufficient');
    expect(est.watts).toBeLessThan(120);

    // Switch from Fixed Power (180W * 0.75 calibration) -> Smart Auto (~est.watts, no calibration double-dip)
    settings.setPaceMode('power');
    const fixedEtaSec = eta.calculateEtaSeconds(0, 10);

    settings.setPaceMode('smart');
    expect(settings.effectivePowerWatts()).toBe(est.watts);
    const smartEtaSec = eta.calculateEtaSeconds(0, 10);

    expect(smartEtaSec).toBeGreaterThan(fixedEtaSec);
  });
});
