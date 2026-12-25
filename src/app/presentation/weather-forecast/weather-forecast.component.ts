import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { WeatherForecastViewModel } from '../../features/weather/weather-forecast.viewmodel';

@Component({
  selector: 'app-weather-forecast',
  standalone: true,
  providers: [WeatherForecastViewModel],
  templateUrl: './weather-forecast.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class WeatherForecastComponent {
  readonly vm = inject(WeatherForecastViewModel);
  readonly close = output<void>();
  protected readonly Math = Math;

  onClose(): void {
    this.close.emit();
  }
}
