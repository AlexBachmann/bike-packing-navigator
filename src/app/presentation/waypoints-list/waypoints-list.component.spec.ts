import { TestBed } from '@angular/core/testing';
import { WaypointsListComponent } from './waypoints-list.component';

describe('WaypointsListComponent', () => {
  it('shows KM marker label in empty state when unit is km', async () => {
    await TestBed.configureTestingModule({
      imports: [WaypointsListComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(WaypointsListComponent);
    fixture.componentRef.setInput('waypoints', []);
    fixture.componentRef.setInput('currentMile', 10);
    fixture.componentRef.setInput('unit', 'km');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('KM 16.1');
    expect(fixture.nativeElement.textContent).not.toContain('Mile 10.0');
  });

  it('renders nearest bailout town banner and emits jumpToMile', async () => {
    const { provideHttpClient } = await import('@angular/common/http');
    const { provideHttpClientTesting } = await import('@angular/common/http/testing');
    await TestBed.configureTestingModule({
      imports: [WaypointsListComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(WaypointsListComponent);
    const jumpSpy = vi.fn();
    fixture.componentInstance.jumpToMile.subscribe(jumpSpy);
    fixture.componentRef.setInput('waypoints', []);
    fixture.componentRef.setInput('currentMile', 50);
    fixture.componentRef.setInput('unit', 'miles');
    fixture.componentRef.setInput('bailoutTown', {
      place: {
        id: 't1',
        name: 'Silverton',
        category: 'town',
        type: 'locality',
        is_in_town: true,
        location: { lat: 37.8, lon: -107.6 },
        distance_to_trail_km: 1.609344,
        route_km: 72,
        route_mile: 44.7
      },
      routeDeltaKm: 8.5,
      routeDeltaMiles: 5.3,
      direction: 'behind',
      offRouteKm: 1.609344,
      offRouteMiles: 1.0,
      estimatedDetourKm: 10.1,
      estimatedDetourMiles: 6.3
    });
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('[data-testid="bailout-town-banner"]') as HTMLElement;
    expect(banner.textContent).toContain('Silverton');
    expect(banner.textContent).toContain('5.3 mi behind');
    (banner.querySelector('button') as HTMLButtonElement).click();
    expect(jumpSpy).toHaveBeenCalledWith(44.7);
  });
});
