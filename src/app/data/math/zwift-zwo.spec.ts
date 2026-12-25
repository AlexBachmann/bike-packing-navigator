import { generateClimbZwoXml } from './zwift-zwo';
import { Climb } from '../models/elevation.model';

describe('zwift-zwo', () => {
  const climb: Climb = {
    id: 'c1',
    name: 'Col d’Izoard Pass',
    state: 'CO',
    startMile: 0,
    endMile: 2,
    startKm: 0,
    endKm: 3.2,
    lengthMiles: 2,
    lengthKm: 3.2,
    startElevationMeters: 2000,
    summitElevationMeters: 2240,
    startElevationFeet: 6562,
    summitElevationFeet: 7349,
    elevationGainMeters: 240,
    elevationGainFeet: 787,
    avgGradePercent: 7.5,
    maxGradePercent: 10.0,
    isIconic: true
  };

  it('generates valid printable-ASCII ERG and FreeRide .zwo XML', () => {
    const pts: [number, number, number, number, number][] = [
      [40.0, -105.0, 2000, 0, 0],
      [40.015, -105.0, 2120, 1.6, 1],
      [40.03, -105.0, 2240, 3.2, 2]
    ];

    const erg = generateClimbZwoXml(climb, pts, [[0, 3.2, 'track', 'gravel', 'grade2']], {
      ftpWatts: 220,
      totalMassKg: 88,
      routeName: 'Colorado Trail',
      mode: 'erg'
    });

    expect(erg).toContain('<workout_file>');
    expect(erg).toContain('<Warmup ');
    expect(erg).toContain('<SteadyState ');
    expect(erg).toContain('<Cooldown ');
    expect(/^[\x09\x0A\x0D\x20-\x7E]+$/.test(erg)).toBe(true);

    const freeride = generateClimbZwoXml(climb, pts, [], {
      ftpWatts: 220,
      totalMassKg: 88,
      routeName: 'Colorado Trail',
      mode: 'freeride'
    });
    expect(freeride).toContain('<FreeRide ');
    expect(freeride).toContain('Grade="');
  });
});
