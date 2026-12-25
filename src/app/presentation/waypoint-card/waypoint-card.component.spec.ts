import { TestBed } from '@angular/core/testing';
import { WaypointCardComponent } from './waypoint-card.component';

describe('WaypointCardComponent', () => {
  it('converts off-route distance using canonical MILES_PER_KM', async () => {
    await TestBed.configureTestingModule({
      imports: [WaypointCardComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(WaypointCardComponent);
    fixture.componentRef.setInput('unit', 'miles');
    fixture.componentRef.setInput('waypoint', {
      id: 'w1',
      name: 'Test Outpost',
      category: 'grocery',
      type: 'grocery',
      town: 'Testville',
      is_in_town: true,
      location: { lat: 40, lon: -105 },
      distance_to_trail_km: 1.609344,
      route_km: 10,
      route_mile: 6.2,
      distanceAheadMiles: 3.1,
      distanceAheadKm: 5.0,
      estimatedHours: 0.3,
      estimatedTimeFormatted: '18m'
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('1.0 mi off route');
  });
});
