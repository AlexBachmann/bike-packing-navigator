import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { WeatherForecastComponent } from './weather-forecast.component';

describe('Presentation WeatherForecastComponent', () => {
  it('should render empty state and emit close when close button clicked', () => {
    TestBed.configureTestingModule({ imports: [WeatherForecastComponent] });
    const fixture: ComponentFixture<WeatherForecastComponent> = TestBed.createComponent(
      WeatherForecastComponent,
    );
    fixture.detectChanges();

    const closeSpy = vi.fn();
    fixture.componentInstance.close.subscribe(closeSpy);

    const closeBtn = fixture.nativeElement.querySelector(
      'button[aria-label="Close weather modal"]',
    ) as HTMLButtonElement;
    expect(closeBtn).toBeTruthy();
    closeBtn.click();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
