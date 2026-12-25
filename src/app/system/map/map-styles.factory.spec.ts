import { getVectorStyleSpec } from './map-styles.factory';
import { PmtilesStorageService } from '../pmtiles/pmtiles-storage.service';

describe('map-styles.factory', () => {
  let originalBase: HTMLBaseElement | null;

  beforeEach(() => {
    originalBase = document.querySelector('base');
    if (!originalBase) {
      originalBase = document.createElement('base');
      document.head.appendChild(originalBase);
    }
  });

  afterEach(() => {
    originalBase?.setAttribute('href', '/');
    vi.restoreAllMocks();
  });

  it('uses resolveBaseHref local glyphs path in offline fallback vector style', async () => {
    originalBase?.setAttribute('href', '/bike-packing-navigator/');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline'));

    const mockPmtiles = {
      isRouteCachedSync: () => true,
      resolveTileUrl: (id: string) => `pmtiles://${id}`
    } as unknown as PmtilesStorageService;

    const spec = await getVectorStyleSpec('dark', 'tour-divide-2025', mockPmtiles);
    expect(spec.glyphs).toBe('/bike-packing-navigator/assets/fonts/{fontstack}/{range}.pbf');
  });
});
