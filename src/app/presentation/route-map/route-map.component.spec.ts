import { TestBed } from '@angular/core/testing';
import { RouteMapStatusPillComponent } from './route-map-status-pill.component';
import { RouteMapPoiFilterComponent } from './route-map-poi-filter.component';
import { RouteMapControlsComponent } from './route-map-controls.component';
import { KM_PER_MILE } from '../../data/math/units';

describe('presentation route-map child components', () => {
  it('formats status pill distance with canonical KM_PER_MILE', () => {
    TestBed.configureTestingModule({ imports: [RouteMapStatusPillComponent] });
    const fixture = TestBed.createComponent(RouteMapStatusPillComponent);
    fixture.componentRef.setInput('currentMile', 10);
    fixture.componentRef.setInput('unit', 'km');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(`KM ${(10 * KM_PER_MILE).toFixed(1)}`);
  });

  it('emits selected POI filter and map control actions', () => {
    TestBed.configureTestingModule({
      imports: [RouteMapPoiFilterComponent, RouteMapControlsComponent]
    });

    const filterFixture = TestBed.createComponent(RouteMapPoiFilterComponent);
    filterFixture.componentRef.setInput('activeFilter', 'all');
    filterFixture.detectChanges();
    const filterSpy = vi.fn();
    filterFixture.componentInstance.filterChange.subscribe(filterSpy);
    const waterBtn = Array.from(filterFixture.nativeElement.querySelectorAll('button')).find(
      (b: any) => b.textContent.includes('Water')
    ) as HTMLButtonElement;
    waterBtn.click();
    expect(filterSpy).toHaveBeenCalledWith('water');

    const ctrlFixture = TestBed.createComponent(RouteMapControlsComponent);
    ctrlFixture.componentRef.setInput('mapStyle', 'dark');
    ctrlFixture.detectChanges();
    const centerSpy = vi.fn();
    const fitSpy = vi.fn();
    const styleSpy = vi.fn();
    ctrlFixture.componentInstance.centerOnRider.subscribe(centerSpy);
    ctrlFixture.componentInstance.fitFullRoute.subscribe(fitSpy);
    ctrlFixture.componentInstance.toggleMapStyle.subscribe(styleSpy);

    const buttons: HTMLButtonElement[] = Array.from(ctrlFixture.nativeElement.querySelectorAll('button'));
    buttons[0].click();
    buttons[1].click();
    buttons[2].click();
    expect(centerSpy).toHaveBeenCalledTimes(1);
    expect(fitSpy).toHaveBeenCalledTimes(1);
    expect(styleSpy).toHaveBeenCalledTimes(1);
  });
});
