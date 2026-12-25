import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { RouteManifestService } from './route-manifest.service';
import { RouteLoaderService } from './route-loader.service';
import { RouteProjectionService } from './route-projection.service';
import { WaypointQueryService } from './waypoint-query.service';
import { RouteDataService } from './route-data.service';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { OfflineRouteDbService } from '../../system/storage/offline-route-db.service';
import { PmtilesMetadataService } from '../../system/pmtiles/pmtiles-metadata.service';
import { SettingsService } from '../settings/settings.service';
import { RouteSummary, RouteDataPackage } from '../../data/models/route.model';

const MOCK_ROUTE: RouteSummary = {
  id: 'ct',
  name: 'Colorado Trail',
  shortName: 'CT',
  startLocation: 'Denver',
  endLocation: 'Durango',
  totalDistanceMiles: 486,
  totalDistanceKm: 782,
  elevationGainFt: 89000,
  elevationGainM: 27127,
  iconicCheckpoints: [],
  description: 'Test route',
  startCoordinates: [39.49, -105.09],
  bounds: [[37.2, -108.0], [39.6, -105.0]]
};

describe('framework route services', () => {
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
    localStorage.clear();
  });

  it('returns structured RouteSelectResult and awaits offline initialization in loadManifest()', async () => {
    const manifest = TestBed.inject(RouteManifestService);
    const network = TestBed.inject(NetworkStatusService);
    const offlineDb = TestBed.inject(OfflineRouteDbService);
    const settings = TestBed.inject(SettingsService);

    settings.setSelectedRouteKey('ct');
    network.setOnline(false);
    vi.spyOn(offlineDb, 'isRouteCached').mockResolvedValue(true);

    const manifestPromise = firstValueFrom(manifest.loadManifest());
    httpTesting.expectOne('/data/routes.json').flush({ routes: [MOCK_ROUTE] });
    await manifestPromise;

    expect(manifest.activeRouteId()).toBe('ct');

    const missing = await manifest.selectRoute('unknown-route', false);
    expect(missing).toEqual({
      ok: false,
      reason: 'not-found',
      message: expect.stringContaining('unknown-route')
    });

    vi.spyOn(offlineDb, 'isRouteCached').mockResolvedValue(false);
    const uncached = await manifest.selectRoute('ct', false);
    expect(uncached).toEqual({
      ok: false,
      reason: 'offline-uncached',
      message: expect.stringContaining('Colorado Trail')
    });
  });

  it('exposes high-precision exactDistanceMeters and exactProjectedMile in RouteProjectionService', () => {
    const projection = TestBed.inject(RouteProjectionService);
    const res = projection.projectOntoPoints(40.0001, -105.0, [
      [40.0, -105.0, 1600, 0, 0],
      [40.0, -104.9, 1600, 8.5, 5.28]
    ]);

    expect(res).not.toBeNull();
    expect(res!.exactDistanceMeters).toBeGreaterThan(10);
    expect(res!.exactDistanceMeters).toBeLessThan(12);
    expect(res!.exactProjectedMile).toBeCloseTo(0, 6);
  });

  it('formats waypoint ETAs without Xh 60m rollover and preserves isWaterMatch contract', () => {
    const loader = TestBed.inject(RouteLoaderService);
    const settings = TestBed.inject(SettingsService);
    const query = TestBed.inject(WaypointQueryService);

    settings.setPaceMode('speed');
    loader.places.set([
      {
        id: 'w1',
        name: 'Spring',
        category: 'water',
        type: 'spring',
        is_in_town: false,
        location: { lat: 40, lon: -105 },
        distance_to_trail_km: 0,
        route_km: 16.09344,
        route_mile: 10
      }
    ]);

    // 10 miles at 5.005 mph = 1.998h -> rounds cleanly to '2h 00m' (never '1h 60m')
    const result = query.calculateWaypointsAhead(0, 5.005, new Set(['grocery']));
    expect(result.length).toBe(1);
    expect(result[0].estimatedTimeFormatted).toBe('2h 00m');
  });

  it('persists loaded turns into offline route package via patchRoutePackage', async () => {
    const loader = TestBed.inject(RouteLoaderService);
    const offlineDb = TestBed.inject(OfflineRouteDbService);
    const patchSpy = vi.spyOn(offlineDb, 'patchRoutePackage').mockResolvedValue();

    loader.activeRouteId.set('ct');
    loader.loadTurns('ct');

    const req = httpTesting.expectOne('/data/routes/ct/turns.json');
    req.flush([
      {
        mile: 1,
        km: 1.6,
        coordinates: [39.5, -105.1],
        direction: 'right',
        deflectionDeg: 90
      }
    ]);

    expect(loader.turns().length).toBe(1);
    expect(patchSpy).toHaveBeenCalledWith('ct', expect.any(Function));
  });

  it('registers PMTiles sizes during loadManifest() and supports custom route CRUD', async () => {
    const manifest = TestBed.inject(RouteManifestService);
    const pmtilesMeta = TestBed.inject(PmtilesMetadataService);
    const offlineDb = TestBed.inject(OfflineRouteDbService);
    const network = TestBed.inject(NetworkStatusService);
    const loader = TestBed.inject(RouteLoaderService);
    const sizeSpy = vi.spyOn(pmtilesMeta, 'registerRouteSizes');

    const routeWithSize: RouteSummary = { ...MOCK_ROUTE, pmtilesSizeBytes: 12345678 };
    const manifestPromise = firstValueFrom(manifest.loadManifest());
    httpTesting.expectOne('/data/routes.json').flush({ routes: [routeWithSize] });
    await manifestPromise;

    expect(sizeSpy).toHaveBeenCalledWith([routeWithSize]);
    expect(pmtilesMeta.getEstimatedSizeBytes('ct')).toBe(12345678);

    const customSummary: RouteSummary = {
      ...MOCK_ROUTE,
      id: 'custom-loop',
      name: 'My Custom Loop',
      shortName: 'MCL',
      isCustom: true
    };
    const customPkg: RouteDataPackage = {
      routeId: 'custom-loop',
      track: {
        total_km: 10,
        total_miles: 6.21,
        points: [
          [40, -105, 1000, 0, 0],
          [40.05, -105, 1200, 5, 3.1],
          [40.1, -105, 900, 10, 6.21]
        ]
      },
      places: [],
      surfaces: [[0, 10, 'track', 'gravel', 'grade2']],
      climbs: [],
      passes: [],
      milestones: [],
      corridorGeoJson: { type: 'FeatureCollection', features: [] },
      cachedAt: Date.now()
    };

    const saveSpy = vi.spyOn(offlineDb, 'saveRoutePackage').mockResolvedValue();
    const getSpy = vi.spyOn(offlineDb, 'getRoutePackage').mockResolvedValue(customPkg);
    const removeSpy = vi.spyOn(offlineDb, 'removeRoutePackage').mockResolvedValue();

    await manifest.registerCustomRoute(customSummary, customPkg);
    expect(saveSpy).toHaveBeenCalled();
    expect(manifest.availableRoutes().some((r) => r.id === 'custom-loop' && r.isCustom)).toBe(true);

    // Offline selection works for custom route
    network.setOnline(false);
    const selectRes = await manifest.selectRoute('custom-loop', false);
    expect(selectRes.ok).toBe(true);

    // Loader reads custom route from offline DB and computes elevation stats
    loader.loadRoute('custom-loop');
    await Promise.resolve();
    await Promise.resolve();
    expect(getSpy).toHaveBeenCalledWith('custom-loop');
    expect(loader.elevationLossMeters()).toBe(300);
    expect(loader.lowestElevationMeters()).toBe(900);
    expect(loader.corridorGeoJson()).toEqual({ type: 'FeatureCollection', features: [] });

    await manifest.deleteCustomRoute('custom-loop');
    expect(removeSpy).toHaveBeenCalledWith('custom-loop');
    expect(manifest.availableRoutes().some((r) => r.id === 'custom-loop')).toBe(false);
    expect(manifest.activeRouteId()).toBeNull();
  });

  it('annotates openStatus, water safety badges, and finds nearest bailout town ahead or behind', () => {
    const loader = TestBed.inject(RouteLoaderService);
    const settings = TestBed.inject(SettingsService);
    const query = TestBed.inject(WaypointQueryService);
    const routeData = TestBed.inject(RouteDataService);

    settings.setPaceMode('speed');
    loader.places.set([
      {
        id: 't-behind',
        name: 'Leadville',
        category: 'town',
        type: 'town',
        is_in_town: true,
        location: { lat: 39.25, lon: -106.29 },
        distance_to_trail_km: 0.5,
        route_km: 150,
        route_mile: 95
      },
      {
        id: 'w-treat',
        name: 'Alpine Creek',
        category: 'water',
        type: 'stream',
        is_in_town: false,
        location: { lat: 39.3, lon: -106.3 },
        distance_to_trail_km: 0,
        route_km: 165,
        route_mile: 102,
        treatment_required: true,
        reliability: 'seasonal'
      },
      {
        id: 'g-closed',
        name: 'Ghost Store',
        category: 'grocery',
        type: 'grocery',
        is_in_town: true,
        location: { lat: 39.35, lon: -106.35 },
        distance_to_trail_km: 0.1,
        route_km: 170,
        route_mile: 105,
        business_status: 'CLOSED_TEMPORARILY'
      },
      {
        id: 't-ahead',
        name: 'Buena Vista',
        category: 'town',
        type: 'town',
        is_in_town: true,
        location: { lat: 38.84, lon: -106.13 },
        distance_to_trail_km: 0,
        route_km: 200,
        route_mile: 120
      }
    ]);

    const wps = query.calculateWaypointsAhead(100, 10);
    const creek = wps.find((w) => w.id === 'w-treat')!;
    expect(creek.isWaterTreatmentRequired).toBe(true);
    expect(creek.isWaterSeasonal).toBe(true);
    expect(creek.waterSafetyLabel).toBe('Seasonal · Filter/Boil');

    const store = wps.find((w) => w.id === 'g-closed')!;
    expect(store.openStatus?.status).toBe('closed_temporarily');

    const bailoutBehind = routeData.findNearestBailoutTown(100);
    expect(bailoutBehind?.place.id).toBe('t-behind');
    expect(bailoutBehind?.direction).toBe('behind');
    expect(bailoutBehind?.routeDeltaMiles).toBeCloseTo(5, 4);

    const bailoutAhead = routeData.findNearestBailoutTown(115);
    expect(bailoutAhead?.place.id).toBe('t-ahead');
    expect(bailoutAhead?.direction).toBe('ahead');
  });
});
