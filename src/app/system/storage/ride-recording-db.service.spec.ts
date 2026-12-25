import { RideRecordingDbService } from './ride-recording-db.service';

describe('system RideRecordingDbService', () => {
  const originalIndexedDB = globalThis.indexedDB;

  afterEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
      writable: true
    });
  });

  it('appends, retrieves, and clears breadcrumb points cleanly (memory fallback)', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true
    });

    const db = new RideRecordingDbService();
    await Promise.all([
      db.appendPoint('ct', { lat: 39.5, lon: -105.1, timestamp: 1 }),
      db.appendPoint('ct', { lat: 39.51, lon: -105.11, timestamp: 2 })
    ]);

    const pts = await db.getPoints('ct');
    expect(pts.length).toBe(2);
    expect(pts[0].timestamp).toBe(1);
    expect(pts[1].timestamp).toBe(2);

    await db.clearRoute('ct');
    expect(await db.getPoints('ct')).toEqual([]);
  });
});
