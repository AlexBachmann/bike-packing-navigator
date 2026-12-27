import { TestBed } from '@angular/core/testing';
import { ROLLING_TELEMETRY_RETENTION_MS } from '../../data/models/telemetry.model';
import { TerrainProfileService } from '../physics/terrain-profile.service';
import { RiderTelemetryService } from './rider-telemetry.service';

describe('Framework RiderTelemetryService', () => {
  let telemetry: RiderTelemetryService;
  let terrain: TerrainProfileService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    telemetry = TestBed.inject(RiderTelemetryService);
    terrain = TestBed.inject(TerrainProfileService);
    terrain.setTrackPoints([
      [45.0, -110.0, 1500, 0, 0],
      [45.09, -110.0, 1700, 10, 6.2137]
    ]);
  });

  it('throttles incoming GPS fixes to ~15s intervals and prunes samples older than 24 hours', async () => {
    const t0 = 1_780_000_000_000;
    const saved1 = await telemetry.recordFix({
      lat: 45.0,
      lon: -110.0,
      gpsEleM: 1525,
      accuracyM: 6,
      speedKph: 16,
      routeId: 'td',
      routeKm: 0,
      timestamp: t0
    });
    expect(saved1).toBe(true);
    expect(telemetry.points()[0].routeEleM).toBe(1500); // uses smoothed route DEM instead of noisy gpsEleM

    // Too soon (5s later): throttled out
    const savedTooSoon = await telemetry.recordFix({
      lat: 45.001,
      lon: -110.0,
      timestamp: t0 + 5_000
    });
    expect(savedTooSoon).toBe(false);
    expect(telemetry.pointCount()).toBe(1);

    // 15s later: recorded
    const saved15s = await telemetry.recordFix({
      lat: 45.002,
      lon: -110.0,
      routeId: 'td',
      routeKm: 0.1,
      timestamp: t0 + 15_000
    });
    expect(saved15s).toBe(true);
    expect(telemetry.pointCount()).toBe(2);

    // 25 hours later: previous 2 points pruned outside 24h retention window
    const savedNextDay = await telemetry.recordFix({
      lat: 45.05,
      lon: -110.0,
      routeId: 'td',
      routeKm: 5.0,
      timestamp: t0 + ROLLING_TELEMETRY_RETENTION_MS + 3600_000
    });
    expect(savedNextDay).toBe(true);
    expect(telemetry.pointCount()).toBe(1);
    expect(telemetry.oldestTimestamp()).toBe(t0 + ROLLING_TELEMETRY_RETENTION_MS + 3600_000);
  });

  it('clears all buffered telemetry points cleanly', async () => {
    const t0 = 1_780_000_000_000;
    await telemetry.recordFix({ lat: 45.0, lon: -110.0, timestamp: t0 });
    expect(telemetry.pointCount()).toBe(1);

    await telemetry.clear();
    expect(telemetry.pointCount()).toBe(0);
    expect(telemetry.oldestTimestamp()).toBeNull();
  });
});
