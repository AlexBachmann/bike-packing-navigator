import { parseGpxXml, serializeRouteToGpx } from './gpx-io';

describe('gpx-io', () => {
  it('round-trips XML-escaped GPX 1.1 tracks with gain/loss/climbs/milestones', () => {
    const gpx = serializeRouteToGpx('Pine & Ridge <Loop>', [
      [40.000, -105.000, 1500, 0, 0],
      [40.010, -105.000, 1650, 1.11, 0.69],
      [40.020, -105.000, 1780, 2.22, 1.38],
      [40.030, -105.000, 1700, 3.33, 2.07]
    ]);

    expect(gpx).toContain('Pine &amp; Ridge &lt;Loop&gt;');
    const parsed = parseGpxXml(gpx);

    expect(parsed.name).toBe('Pine & Ridge <Loop>');
    expect(parsed.trackPoints.length).toBe(4);
    expect(parsed.totalKm).toBeGreaterThan(3.0);
    expect(parsed.elevationGainM).toBe(280);
    expect(parsed.elevationLossM).toBe(80);
    expect(parsed.lowestEleM).toBe(1500);
    expect(parsed.highestEleM).toBe(1780);
    expect(parsed.climbs.length).toBe(1);
    expect(parsed.passes.length).toBe(1);
    expect(parsed.milestones.length).toBe(2);
  });

  it('supports <rtept> fallback and throws on insufficient points', () => {
    const rteGpx = `
      <gpx><rte><name>Fallback</name>
        <rtept lat="39.0" lon="-105.0"><ele>2000</ele></rtept>
        <rtept lat="39.01" lon="-105.0"><ele>2050</ele></rtept>
      </rte></gpx>`;
    const parsed = parseGpxXml(rteGpx);
    expect(parsed.name).toBe('Fallback');
    expect(parsed.trackPoints.length).toBe(2);

    expect(() => parseGpxXml('<gpx></gpx>')).toThrow();
  });
});
