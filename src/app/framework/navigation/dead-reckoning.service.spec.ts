import { TestBed } from '@angular/core/testing';
import {
  DECELERATION_DURATION_SECONDS,
  DeadReckoningService,
  MAX_EXTRAPOLATION_SECONDS,
  computeExtrapolatedDistanceMeters,
} from './dead-reckoning.service';

describe('Framework DeadReckoningService', () => {
  it('should extrapolate monotonically forward during deceleration without teleporting backwards', () => {
    const speedKph = 36; // 10 m/s
    let prevDist = 0;

    for (let t = 0; t <= MAX_EXTRAPOLATION_SECONDS + DECELERATION_DURATION_SECONDS + 2; t += 0.25) {
      const { distanceMeters, effectiveSpeedKph } = computeExtrapolatedDistanceMeters(speedKph, t);
      expect(distanceMeters).toBeGreaterThanOrEqual(prevDist);
      expect(effectiveSpeedKph).toBeGreaterThanOrEqual(0);
      prevDist = distanceMeters;
    }

    // Exact analytic integral: 10 * 4 + 10 * (2 - 2^2/(2*2)) = 40 + 10 = 50 m
    const halted = computeExtrapolatedDistanceMeters(speedKph, 10);
    expect(halted.distanceMeters).toBeCloseTo(50, 6);
    expect(halted.effectiveSpeedKph).toBe(0);
  });

  it('should guard pole singularity when latitude is near ±90°', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(DeadReckoningService);
    service.updateGpsFix(
      { latitude: 90, longitude: 0, timestamp: 1000, heading: 90 },
      18,
    );

    expect(Number.isFinite(service.interpolatedCoords()![0])).toBe(true);
    expect(Number.isFinite(service.interpolatedCoords()![1])).toBe(true);
    service.stop();
  });

  it('should immediately adopt new speed via updateSpeed while tracking', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(DeadReckoningService);
    service.updateGpsFix(
      { latitude: 45, longitude: -110, timestamp: 1000, heading: 0 },
      15,
    );
    expect(service.speedKph()).toBe(15);

    service.updateSpeed(30);
    expect(service.speedKph()).toBe(30);
    service.stop();
  });
});
