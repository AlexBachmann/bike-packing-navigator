import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { ElevationProfileChartComponent } from './elevation-profile-chart.component';
import { ElevationProfileComponent } from './elevation-profile.component';

describe('Presentation ElevationProfileComponent & Chart', () => {
  it('should guard zero-width scrub container against div-by-zero NaN', () => {
    TestBed.configureTestingModule({ imports: [ElevationProfileComponent] });
    const fixture = TestBed.createComponent(ElevationProfileComponent);
    const comp = fixture.componentInstance;
    const spy = vi.spyOn(comp.vm, 'handleScrubRatio');

    const fakeTarget = {
      getBoundingClientRect: () => ({ left: 0, width: 0, top: 0, height: 0 }),
    };
    comp.handleScrubEvent({ currentTarget: fakeTarget, clientX: 50 } as any, true);
    expect(spy).not.toHaveBeenCalled();
  });

  it('should expose role="button" and keyboard handlers on SVG pass markers', () => {
    TestBed.configureTestingModule({ imports: [ElevationProfileChartComponent] });
    const fixture: ComponentFixture<ElevationProfileChartComponent> = TestBed.createComponent(
      ElevationProfileChartComponent,
    );
    fixture.componentRef.setInput('visiblePasses', [
      {
        id: 'p1',
        name: 'Indiana Pass',
        state: 'CO',
        routeMile: 10,
        routeKm: 16.09,
        elevationMeters: 3630,
        elevationFeet: 11910,
        lat: 37.4,
        lon: -106.5,
        difficulty: 'extreme',
        notes: '',
        svgX: 200,
        svgY: 80,
      },
    ]);
    fixture.detectChanges();

    const jumpSpy = vi.fn();
    fixture.componentInstance.jumpToMile.subscribe(jumpSpy);

    const marker = fixture.nativeElement.querySelector('g[role="button"]') as SVGGElement;
    expect(marker).toBeTruthy();
    expect(marker.getAttribute('tabindex')).toBe('0');

    marker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(jumpSpy).toHaveBeenCalledWith(10);
  });
});
