import {
  barometricAirDensity,
  computeSurfaceCrr,
  DEFAULT_CDA,
  DEFAULT_RHO,
  ETA,
  G,
  STEP_METERS,
  WET_MUD_CRR_MULTIPLIER
} from './physics-constants';

describe('physics-constants', () => {
  it('exposes canonical constants matching app semantics', () => {
    expect(G).toBe(9.80665);
    expect(ETA).toBe(0.96);
    expect(DEFAULT_CDA).toBe(0.48);
    expect(DEFAULT_RHO).toBe(1.08);
    expect(STEP_METERS).toBe(50);
    expect(WET_MUD_CRR_MULTIPLIER).toBe(2.2);
  });

  it('computes barometric air density accurately across elevations', () => {
    expect(barometricAirDensity(0)).toBeCloseTo(1.225, 4);
    expect(barometricAirDensity(-500)).toBeCloseTo(1.225, 4);
    expect(barometricAirDensity(2000)).toBeCloseTo(0.968, 2);
    expect(barometricAirDensity(4000)).toBeCloseTo(0.765, 2);
    expect(barometricAirDensity(4000)).toBeLessThan(barometricAirDensity(0));
  });

  it('computes Crr matching surface, tracktype, and singletrack penalties', () => {
    expect(computeSurfaceCrr('asphalt', 'grade1', 'primary')).toBeCloseTo(0.0055, 4);
    expect(computeSurfaceCrr('gravel', 'grade2', 'track')).toBeCloseTo(0.0123, 4);
    expect(computeSurfaceCrr('dirt', 'grade4', 'path')).toBeCloseTo(0.0283, 4);
    expect(computeSurfaceCrr('unknown', 'unknown', 'unclassified')).toBeCloseTo(0.0123, 4);
  });
});
