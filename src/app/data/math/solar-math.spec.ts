import { computeSolarTimes } from './solar-math';

describe('solar-math', () => {
  it('computes reasonable daylight window for mid-latitude summer equinox/solstice', () => {
    // Denver, CO on June 21 at 18:00 UTC (midday local MDT)
    const res = computeSolarTimes(39.7392, -104.9903, new Date('2026-06-21T18:00:00Z'));
    expect(res.polarDay).toBe(false);
    expect(res.polarNight).toBe(false);
    expect(res.isDaylight).toBe(true);
    expect(res.daylightRemainingMinutes).toBeGreaterThan(300);
    expect(res.sunriseHour).not.toBeNull();
    expect(res.sunsetHour).not.toBeNull();
    expect(res.nextSunsetDate).not.toBeNull();
  });

  it('detects polar day and polar night cleanly', () => {
    const summerArctic = computeSolarTimes(78.22, 15.63, new Date('2026-06-21T12:00:00Z'));
    expect(summerArctic.polarDay).toBe(true);
    expect(summerArctic.isDaylight).toBe(true);
    expect(summerArctic.sunriseHour).toBeNull();

    const winterArctic = computeSolarTimes(78.22, 15.63, new Date('2026-12-21T12:00:00Z'));
    expect(winterArctic.polarNight).toBe(true);
    expect(winterArctic.isDaylight).toBe(false);
    expect(winterArctic.daylightRemainingMinutes).toBe(0);
  });
});
