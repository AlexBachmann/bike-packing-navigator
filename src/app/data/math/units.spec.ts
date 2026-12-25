import {
  KM_PER_MILE,
  METERS_PER_MILE,
  MILES_PER_KM,
  FEET_PER_METER,
  LBS_PER_KG,
  formatDurationSeconds,
  formatDurationHours
} from './units';

describe('units', () => {
  it('exposes consistent canonical conversion constants', () => {
    expect(KM_PER_MILE).toBe(1.609344);
    expect(METERS_PER_MILE).toBe(1609.344);
    expect(MILES_PER_KM * KM_PER_MILE).toBeCloseTo(1, 12);
    expect(FEET_PER_METER).toBe(3.28084);
    expect(LBS_PER_KG).toBe(2.20462);
  });

  describe('formatDurationSeconds', () => {
    it('formats sub-hour, hour, and multi-day durations', () => {
      expect(formatDurationSeconds(0)).toBe('0m');
      expect(formatDurationSeconds(1800)).toBe('30m');
      expect(formatDurationSeconds(3600)).toBe('1h 00m');
      expect(formatDurationSeconds(3 * 3600 + 5 * 60)).toBe('3h 05m');
      expect(formatDurationSeconds(26 * 3600)).toBe('1d 2h');
    });

    it('never emits Xh 60m rollover values', () => {
      expect(formatDurationSeconds(3599)).toBe('1h 00m');
      expect(formatDurationSeconds(7199)).toBe('2h 00m');
      expect(formatDurationSeconds(59.9 * 60)).toBe('1h 00m');
      expect(formatDurationSeconds(119.6 * 60)).toBe('2h 00m');
      expect(formatDurationSeconds(23 * 3600 + 59.9 * 60)).toBe('1d 0h');
    });

    it('handles negative, NaN, and Infinity safely', () => {
      expect(formatDurationSeconds(-120)).toBe('0m');
      expect(formatDurationSeconds(Number.NaN)).toBe('0m');
      expect(formatDurationSeconds(Number.POSITIVE_INFINITY)).toBe('0m');
    });
  });

  describe('formatDurationHours', () => {
    it('formats durations matching existing app conventions', () => {
      expect(formatDurationHours(0.5)).toBe('30m');
      expect(formatDurationHours(4.25)).toBe('4h 15m');
      expect(formatDurationHours(26)).toBe('1d 2h');
      expect(formatDurationHours(50.5)).toBe('2d 2h');
    });

    it('never emits Xh 60m rollover values', () => {
      expect(formatDurationHours(1 + 59.9 / 60)).toBe('2h 00m');
      expect(formatDurationHours(59.9 / 60)).toBe('1h 00m');
      expect(formatDurationHours(23 + 59.9 / 60)).toBe('1d 0h');
    });
  });
});
