import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AtlasClimbDetail, AtlasTownDetail } from '../data';
import { AtlasDataService, SeoService } from '../system';
import { ClimbDetailComponent } from './climb-detail/climb-detail.component';
import { PaginationComponent } from './shared/pagination.component';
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
    expect(fixture.nativeElement.textContent).toContain('98.6% UPPER HIKE-A-BIKE');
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
});
