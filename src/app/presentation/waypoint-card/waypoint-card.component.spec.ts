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

  it('renders openStatus CLOSED_TEMPORARILY, address, description, and water safety badges', async () => {
    await TestBed.configureTestingModule({
      imports: [WaypointCardComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(WaypointCardComponent);
    fixture.componentRef.setInput('waypoint', {
      id: 'w2',
      name: 'Canyon Spring',
      category: 'water',
      type: 'water',
      is_in_town: false,
      location: { lat: 31.5, lon: -110.5 },
      distance_to_trail_km: 0.02,
      route_km: 12,
      route_mile: 7.5,
      distanceAheadMiles: 1.3,
      distanceAheadKm: 2.1,
      estimatedHours: 0.1,
      estimatedTimeFormatted: '6m',
      address: 'Forest Road 163',
      description: 'Seasonal spring; filter before drinking.',
      source_type: 'spring',
      isWaterTreatmentRequired: true,
      isWaterSeasonal: true,
      openStatus: { status: 'closed_temporarily', label: 'Closed temporarily' }
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('CLOSED_TEMPORARILY');
    expect(text).toContain('Forest Road 163');
    expect(text).toContain('Seasonal spring; filter before drinking.');
    expect(text).toContain('Spring');
    expect(text).toContain('Filter/Boil');
    expect(text).toContain('Seasonal');
  });
});
