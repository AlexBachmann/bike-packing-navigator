import { TileCacheService } from './tile-cache.service';

describe('system TileCacheService LRU', () => {
  it('promotes accessed entries so eviction removes least-recently-used tile', async () => {
    const service = new TileCacheService();
    (service as unknown as { MAX_IN_MEMORY_TILES: number }).MAX_IN_MEMORY_TILES = 2;

    await service.putTile('tile-1', new Response('1'));
    await service.putTile('tile-2', new Response('2'));

    // Access tile-1 so tile-2 becomes least recently used
    await service.getTile('tile-1');

    await service.putTile('tile-3', new Response('3'));

    expect(await service.hasTile('tile-1')).toBe(true);
    expect(await service.hasTile('tile-2')).toBe(false);
    expect(await service.hasTile('tile-3')).toBe(true);
  });
});
