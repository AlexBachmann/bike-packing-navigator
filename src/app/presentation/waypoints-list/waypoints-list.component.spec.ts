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
});
