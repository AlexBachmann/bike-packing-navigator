import {
  haversineMeters,
  calculateBearing,
  calculateDeflectionAngle,
  normalizeBearing,
  calculateRelativeWind,
  getCoordinateAtKm,
  interpolateTrackPointAtMile,
  interpolateTrackPointAtMeters
} from './geo-math';

describe('geo-math', () => {
  it('computes haversine distance and returns 0 for identical points', () => {
    expect(haversineMeters(51.1784, -115.5708, 51.1784, -115.5708)).toBe(0);
    const dist = haversineMeters(0, 0, 0, 1);
    expect(dist).toBeGreaterThan(111000);
    expect(dist).toBeLessThan(111500);
  });

  it('computes bearings, deflection, and normalization', () => {
    expect(calculateBearing(0, 0, 0, 0)).toBe(0);
    expect(calculateBearing(0, 0, 1, 0)).toBeCloseTo(0, 4);
    expect(calculateBearing(0, 0, 0, 1)).toBeCloseTo(90, 4);
    expect(calculateBearing(0, 0, -1, 0)).toBeCloseTo(180, 4);
    expect(calculateDeflectionAngle(350, 10)).toBeCloseTo(20, 6);
    expect(calculateDeflectionAngle(10, 350)).toBeCloseTo(-20, 6);
    expect(normalizeBearing(-45)).toBe(315);
    expect(normalizeBearing(725)).toBe(5);
  });

  it('computes relative headwind and tailwind components', () => {
    const headwind = calculateRelativeWind(0, 0, 20);
    expect(headwind.headwindKmh).toBe(20);
    expect(headwind.tailwindKmh).toBe(-20);
    expect(headwind.relativeAngleDeg).toBe(0);

    const tailwind = calculateRelativeWind(0, 180, 15);
    expect(tailwind.headwindKmh).toBe(-15);
    expect(tailwind.tailwindKmh).toBe(15);
  });

  it('preserves sub-meter elevation precision in getCoordinateAtKm', () => {
    const track: [number, number, number, number, number][] = [
      [51.0, -115.0, 1000.0, 0, 0],
      [51.0, -115.1, 1001.0, 1, 0.621371]
    ];
    const pt = getCoordinateAtKm(0.25, track);
    expect(pt.ele).toBeCloseTo(1000.25, 6);
    expect(pt.lon).toBeCloseTo(-115.025, 6);
  });

  it('interpolates 5D tracks and scales when rawTotalMiles differs', () => {
    const track: [number, number, number, number, number][] = [
      [40.0, -105.0, 1500, 0, 0],
      [40.2, -105.2, 2500, 16.09344, 10]
    ];
    const mid = interpolateTrackPointAtMile(5, track);
    expect(mid).toEqual({ lat: 40.1, lon: -105.1, ele: 2000, km: 8.04672, mile: 5 });

    const scaled = interpolateTrackPointAtMile(10, track, 20);
    expect(scaled?.mile).toBeCloseTo(5, 6);
  });

  it('interpolates 7D guidance tracks using index [6] canonical mile', () => {
    const track7D: [number, number, number, number, number, number, number][] = [
      [40.0, -105.0, 1500, 0, 0, 0, 100],
      [40.2, -105.2, 2500, 10, 6.21, 5, 110]
    ];
    const pt = interpolateTrackPointAtMile(105, track7D);
    expect(pt).not.toBeNull();
    expect(pt?.lat).toBeCloseTo(40.1, 6);
    expect(pt?.ele).toBeCloseTo(2000, 6);
    expect(pt?.mile).toBeCloseTo(105, 6);
  });

  it('interpolates track points at target meters for 5D and 7D tuples', () => {
    const track7D: [number, number, number, number, number, number, number][] = [
      [40.0, -105.0, 1500, 0, 0, 0, 10],
      [40.4, -105.4, 2300, 4, 2.485, 2, 12]
    ];
    const pt = interpolateTrackPointAtMeters(1000, track7D);
    expect(pt?.km).toBeCloseTo(1, 6);
    expect(pt?.lat).toBeCloseTo(40.1, 6);
    expect(pt?.ele).toBeCloseTo(1700, 6);
    expect(pt?.mile).toBeCloseTo(10.5, 6);
  });
});
