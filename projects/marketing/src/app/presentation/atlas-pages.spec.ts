import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AtlasClimbDetail, AtlasRouteDetail, AtlasTownDetail } from '../data';
import { AtlasDataService, SeoService } from '../system';
import { AtlasMapComponent, latToWorldY, lonToWorldX } from './shared/atlas-map.component';
import { ClimbDetailComponent } from './climb-detail/climb-detail.component';
import { PaginationComponent } from './shared/pagination.component';
import { RouteDetailComponent } from './route-detail/route-detail.component';
import { TownDetailComponent } from './town-detail/town-detail.component';

function buildMockClimb(): AtlasClimbDetail {
  const leaderboard = Array.from({ length: 25 }, (_, i) => ({
    rank: i + 1,
    name: `Rider ${i + 1}`,
    slug: `rider-${i + 1}`,
    year: i % 2 === 0 ? 2025 : 2024,
    category: i === 1 ? (null as unknown as string) : i % 5 === 0 ? 'Singlespeed' : 'Men',
    durationSec: 4000 + i * 100,
    avgSpeedKmh: 7.5 - i * 0.1,
    vamMetersPerHour: 640 - i * 10,
    uncertaintySec: 30,
  }));
  return {
    route: {
      routeSlug: 'tour-divide',
      routeId: 'tour-divide-2025',
      name: 'Tour Divide',
      shortName: 'Tour Divide',
      badge: 'TD2',
      hasEmpirical: true,
      gpxUrl: 'assets/atlas/gpx/tour-divide.gpx',
    },
    climb: {
      id: 'climb-13',
      slug: 'crossing-creek-pass-koko-claims',
      name: 'Crossing Creek Pass (Koko Claims)',
      category: 'HC',
      startKm: 158.4,
      endKm: 167.3,
      lengthKm: 8.9,
      elevationGainM: 760,
      avgGradePct: 8.5,
      maxGradePct: 30.8,
      startEleM: 1286,
      summitEleM: 2046,
      isIconic: true,
      surfaceSummary: 'Rough gravel / hike-a-bike',
      parkName: 'Elk Valley',
      trailName: 'Koko Claims',
      landmark: 'Crossing Creek',
      state: 'BC',
      notes: 'Brutal final pitch.',
      hab: {
        hasHikeABike: true,
        maxHabProbAll: 98.6,
        maxHabProbFast: 96.4,
        habFloorKmh: 2.29,
        habStartKm: 161.0,
        habEndKm: 167.0,
      },
    },
    profile: [
      { km: 158.4, ele: 1286, gradePct: 6, hab: false },
      { km: 163.0, ele: 1650, gradePct: 14, hab: true },
      { km: 167.3, ele: 2046, gradePct: 18, hab: true },
    ],
    track: [
      [50.2, -115.1, 1286, 158.4],
      [50.22, -115.08, 2046, 167.3],
    ],
    empirical: {
      validAttempts: 703,
      durationSecP10: 5400,
      durationSecP50: 9600,
      durationSecP90: 14000,
      singlespeedP50Sec: 7920,
      midClimbStopPct: 33.3,
      arrivalHourHistogram: Array.from({ length: 24 }, (_, h) => (h === 17 ? 80 : 10)),
      leaderboard,
      sampleRiders: 1906,
      yearsCovered: [2016, 2026],
    },
    prevClimb: null,
    nextClimb: null,
  };
}

function buildMockTown(): AtlasTownDetail {
  const places = Array.from({ length: 15 }, (_, i) => ({
    id: `p-${i}`,
    name: i < 5 ? `Grocer ${i + 1}` : `Hotel ${i + 1}`,
    group: (i < 5 ? 'grocery' : 'lodging') as 'grocery' | 'lodging',
    rawCategory: i < 5 ? 'grocery' : 'hotel',
    type: i < 5 ? 'supermarket' : 'hotel',
    lat: 49.5 + i * 0.001,
    lon: -115.06,
    distanceToTrailKm: 0.1 * (i + 1),
    routeKm: 250.8,
    address: 'Fernie, BC',
    openingHours: ['Open 08:00–21:00'],
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=49.5,-115.06',
  }));
  return {
    route: {
      routeSlug: 'tour-divide',
      routeId: 'tour-divide-2025',
      name: 'Tour Divide',
      shortName: 'Tour Divide',
      badge: 'TD2',
      hasEmpirical: true,
      gpxUrl: 'assets/atlas/gpx/tour-divide.gpx',
    },
    town: {
      name: 'Fernie',
      slug: 'fernie',
      routeKm: 250.8,
      lat: 49.504,
      lon: -115.063,
      poiCount: 15,
      categoryCounts: { grocery: 5, lodging: 10 },
      townTax: {
        placeName: 'Fernie',
        routeKm: 250.8,
        stopRatePct: 72.7,
        dwellMinutesP25: 30,
        dwellMinutesP50: 50,
        dwellMinutesP75: 73,
        overnightTrapByArrivalHour: Array(24).fill(0),
      },
    },
    track: [
      [49.5, -115.06, 1000, 249.0],
      [49.51, -115.07, 1010, 252.0],
    ],
    places,
    prevTown: null,
    nextTown: null,
  };
}

describe('Marketing Atlas components', () => {
  it('PaginationComponent emits page changes within bounds', () => {
    TestBed.configureTestingModule({ imports: [PaginationComponent] });
    const fixture: ComponentFixture<PaginationComponent> = TestBed.createComponent(PaginationComponent);
    fixture.componentRef.setInput('currentPage', 1);
    fixture.componentRef.setInput('totalItems', 25);
    fixture.componentRef.setInput('pageSize', 10);
    fixture.detectChanges();

    const emitted: number[] = [];
    fixture.componentInstance.pageChange.subscribe((p) => emitted.push(p));
    fixture.componentInstance.goTo(2);
    fixture.componentInstance.goTo(99);
    expect(emitted).toEqual([2, 3]);
    expect(fixture.nativeElement.textContent).toContain('Showing 1–10 of 25');
  });

  it('ClimbDetailComponent paginates and filters leaderboard', async () => {
    const atlasMock = { getClimb: vi.fn().mockResolvedValue(buildMockClimb()) };
    await TestBed.configureTestingModule({
      imports: [ClimbDetailComponent],
      providers: [
        provideRouter([]),
        SeoService,
        { provide: AtlasDataService, useValue: atlasMock },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ClimbDetailComponent);
    await fixture.componentInstance.vm.load('tour-divide', 'crossing-creek-pass-koko-claims');
    fixture.detectChanges();

    expect(fixture.componentInstance.vm.paginatedLeaderboard().length).toBe(10);
    expect(fixture.nativeElement.textContent).toContain('98.6% OF RIDERS PUSH');
    expect(fixture.componentInstance.vm.peakArrivalHour()?.label).toBe('17:00');

    fixture.componentInstance.vm.setCategory('singlespeed');
    expect(fixture.componentInstance.vm.filteredLeaderboard().length).toBe(5);
    expect(fixture.componentInstance.vm.currentPage()).toBe(1);
  });

  it('TownDetailComponent filters categories and paginates places', async () => {
    const atlasMock = { getTown: vi.fn().mockResolvedValue(buildMockTown()) };
    await TestBed.configureTestingModule({
      imports: [TownDetailComponent],
      providers: [
        provideRouter([]),
        SeoService,
        { provide: AtlasDataService, useValue: atlasMock },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(TownDetailComponent);
    await fixture.componentInstance.vm.load('tour-divide', 'fernie');
    fixture.detectChanges();

    expect(fixture.componentInstance.vm.paginatedPlaces().length).toBe(10);
    expect(fixture.nativeElement.textContent).toContain('72.7%');

    fixture.componentInstance.vm.setGroup('grocery');
    expect(fixture.componentInstance.vm.filteredPlaces().length).toBe(5);
    expect(fixture.componentInstance.vm.currentPage()).toBe(1);
  });

  it('AtlasMapComponent renders tiles inside SVG aligned with marker Web Mercator coordinates', () => {
    TestBed.configureTestingModule({ imports: [AtlasMapComponent] });
    const fixture = TestBed.createComponent(AtlasMapComponent);
    const banff = { lat: 51.16127, lon: -115.56016, label: 'Banff', kind: 'start' as const };
    const antelope = { lat: 31.33343, lon: -108.53, label: 'Antelope Wells', kind: 'summit' as const };

    fixture.componentRef.setInput('track', [
      [banff.lat, banff.lon, 1408, 0],
      [41.2, -109.5, 2100, 2200],
      [antelope.lat, antelope.lon, 1420, 4312],
    ]);
    fixture.componentRef.setInput('markers', [banff, antelope]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('img').length).toBe(0);
    const images = Array.from(el.querySelectorAll('svg image'));
    expect(images.length).toBeGreaterThan(0);

    const lay = fixture.componentInstance.layout()!;
    const expectedChecks = [
      { marker: banff, projected: lay.markers[0] },
      { marker: antelope, projected: lay.markers[1] },
    ];
    for (const { marker, projected } of expectedChecks) {
      const worldX = lonToWorldX(marker.lon, lay.zoom);
      const worldY = latToWorldY(marker.lat, lay.zoom);
      const tx = Math.floor(worldX / 256);
      const ty = Math.floor(worldY / 256);
      const suffix = `/${lay.zoom}/${ty}/${tx}`;
      const tileEl = images.find((img) => img.getAttribute('href')?.endsWith(suffix));
      expect(tileEl).toBeTruthy();

      const tileX = Number(tileEl!.getAttribute('x'));
      const tileY = Number(tileEl!.getAttribute('y'));
      expect(projected.x).toBeGreaterThanOrEqual(tileX);
      expect(projected.x).toBeLessThanOrEqual(tileX + 256);
      expect(projected.y).toBeGreaterThanOrEqual(tileY);
      expect(projected.y).toBeLessThanOrEqual(tileY + 256);

      expect(Math.abs(projected.x - tileX - (worldX - tx * 256))).toBeLessThan(0.5);
      expect(Math.abs(projected.y - tileY - (worldY - ty * 256))).toBeLessThan(0.5);
    }
  });

  it('RouteDetailComponent defaults climbCategory to iconic when available and falls back to all', async () => {
    const baseRoute = (withIconic: boolean): AtlasRouteDetail => ({
      routeSlug: 'demo-route',
      routeId: 'demo-route',
      name: 'Demo Route',
      shortName: 'Demo',
      badge: 'DM',
      startLocation: 'Start',
      endLocation: 'Finish',
      description: 'Test',
      distanceKm: 200,
      elevationGainM: 3000,
      highestElevationM: 2500,
      highestPoint: 'Summit',
      iconicCheckpoints: [],
      bounds: [[49, -115], [50, -114]],
      gpxUrl: 'assets/atlas/gpx/demo.gpx',
      gpxSizeBytes: 100000,
      poiCount: 0,
      climbCount: 2,
      townCount: 0,
      hasEmpirical: false,
      empiricalSummary: null,
      track: [[49, -115, 1000, 0], [50, -114, 1500, 200]],
      profile: [],
      climbs: [
        {
          id: 'c1',
          slug: 'iconic-pass',
          name: 'Iconic Pass',
          category: 'HC',
          startKm: 10,
          endKm: 20,
          lengthKm: 10,
          elevationGainM: 900,
          avgGradePct: 9,
          maxGradePct: 16,
          startEleM: 1200,
          summitEleM: 2100,
          isIconic: withIconic,
          hasHikeABike: false,
          maxHabProbAll: 0,
          hasLeaderboard: false,
          attemptCount: 0,
          recordSec: null,
          recordRider: null,
          recordYear: null,
        },
        {
          id: 'c2',
          slug: 'minor-hill',
          name: 'Minor Hill',
          category: 'Cat 4',
          startKm: 50,
          endKm: 52,
          lengthKm: 2,
          elevationGainM: 120,
          avgGradePct: 6,
          maxGradePct: 8,
          startEleM: 1200,
          summitEleM: 1320,
          isIconic: false,
          hasHikeABike: false,
          maxHabProbAll: 0,
          hasLeaderboard: false,
          attemptCount: 0,
          recordSec: null,
          recordRider: null,
          recordYear: null,
        },
      ],
      towns: [],
    });

    const atlasMock = {
      getRoute: vi
        .fn()
        .mockResolvedValueOnce(baseRoute(true))
        .mockResolvedValueOnce(baseRoute(false)),
    };
    await TestBed.configureTestingModule({
      imports: [RouteDetailComponent],
      providers: [
        provideRouter([]),
        SeoService,
        { provide: AtlasDataService, useValue: atlasMock },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RouteDetailComponent);
    expect(fixture.componentInstance.categoryFilters[0].key).toBe('iconic');

    await fixture.componentInstance.vm.load('demo-route');
    fixture.detectChanges();
    expect(fixture.componentInstance.vm.climbCategory()).toBe('iconic');
    expect(fixture.componentInstance.vm.filteredClimbs().map((c) => c.slug)).toEqual(['iconic-pass']);

    await fixture.componentInstance.vm.load('demo-route');
    fixture.detectChanges();
    expect(fixture.componentInstance.vm.climbCategory()).toBe('all');
    expect(fixture.componentInstance.vm.filteredClimbs().length).toBe(2);
  });

  it('RouteDetailComponent paginates climbs (10/page) and towns (12/page) and resets on filter/search', async () => {
    const climbs = Array.from({ length: 15 }, (_, i) => ({
      id: `c-${i}`,
      slug: `climb-${i}`,
      name: `Climb ${i + 1}`,
      category: i < 3 ? 'HC' : 'Cat 3',
      startKm: i * 10,
      endKm: i * 10 + 5,
      lengthKm: 5,
      elevationGainM: 300,
      avgGradePct: 6,
      maxGradePct: 10,
      startEleM: 1000,
      summitEleM: 1300,
      isIconic: false,
      hasHikeABike: false,
      maxHabProbAll: 0,
      hasLeaderboard: false,
      attemptCount: 0,
      recordSec: null,
      recordRider: null,
      recordYear: null,
    }));
    const towns = Array.from({ length: 15 }, (_, i) => ({
      name: `Town ${i + 1}`,
      slug: `town-${i + 1}`,
      routeKm: i * 15,
      lat: 50,
      lon: -115,
      poiCount: 5,
      categoryCounts: { grocery: 1 },
      stopRatePct: null,
      dwellMinutesP50: null,
      dwellMinutesP25: null,
      dwellMinutesP75: null,
    }));
    const routeData: AtlasRouteDetail = {
      routeSlug: 'paged-route',
      routeId: 'paged-route',
      name: 'Paged Route',
      shortName: 'Paged',
      badge: 'PR',
      startLocation: 'A',
      endLocation: 'B',
      description: 'Test',
      distanceKm: 300,
      elevationGainM: 4000,
      highestElevationM: 2500,
      highestPoint: 'Peak',
      iconicCheckpoints: [],
      bounds: [[49, -115], [50, -114]],
      gpxUrl: 'assets/atlas/gpx/paged.gpx',
      gpxSizeBytes: 100000,
      poiCount: 75,
      climbCount: 15,
      townCount: 15,
      hasEmpirical: false,
      empiricalSummary: null,
      track: [[49, -115, 1000, 0], [50, -114, 1500, 300]],
      profile: [],
      climbs,
      towns,
    };

    const atlasMock = { getRoute: vi.fn().mockResolvedValue(routeData) };
    await TestBed.configureTestingModule({
      imports: [RouteDetailComponent],
      providers: [
        provideRouter([]),
        SeoService,
        { provide: AtlasDataService, useValue: atlasMock },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RouteDetailComponent);
    const vm = fixture.componentInstance.vm;
    await vm.load('paged-route');
    fixture.detectChanges();

    expect(vm.paginatedClimbs().length).toBe(10);
    vm.climbPage.set(2);
    expect(vm.paginatedClimbs().length).toBe(5);
    vm.setClimbCategory('HC');
    expect(vm.climbPage()).toBe(1);
    expect(vm.paginatedClimbs().length).toBe(3);

    vm.setClimbCategory('all');
    vm.climbPage.set(2);
    vm.setClimbSearch('Climb 1');
    expect(vm.climbPage()).toBe(1);

    expect(vm.paginatedTowns().length).toBe(12);
    vm.townPage.set(2);
    expect(vm.paginatedTowns().length).toBe(3);
    vm.setTownSearch('Town 1');
    expect(vm.townPage()).toBe(1);
  });
});
