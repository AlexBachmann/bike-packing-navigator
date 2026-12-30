import { ChangeDetectionStrategy, Component, effect, inject, input, output } from '@angular/core';
import { KM_PER_MILE } from '../../data/math/units';
import { Climb, MountainPass } from '../../data/models/elevation.model';
import { DistanceUnit } from '../../data/models/settings.model';
import { ElevationProfileViewModel } from '../../features/elevation-profile/elevation-profile.viewmodel';
import { WeatherForecastComponent } from '../weather-forecast/weather-forecast.component';
import { ClimbCardComponent } from './climb-card.component';
import { ElevationProfileChartComponent } from './elevation-profile-chart.component';

@Component({
  selector: 'app-elevation-profile',
  standalone: true,
  imports: [WeatherForecastComponent, ElevationProfileChartComponent, ClimbCardComponent],
  providers: [ElevationProfileViewModel],
  templateUrl: './elevation-profile.component.html',
  styleUrl: './elevation-profile.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class ElevationProfileComponent {
  readonly vm = inject(ElevationProfileViewModel);

  readonly currentMile = input<number>(0);
  readonly unit = input<DistanceUnit>('miles');
  readonly avgSpeedMph = input<number>(10.5);
  readonly riderPowerWatts = input<number>(100);
  readonly passesInput = input<MountainPass[] | null>(null, { alias: 'passes' });
  readonly climbsInput = input<Climb[] | null>(null, { alias: 'climbs' });

  readonly selectMile = output<number>();

  constructor() {
    effect(() => {
      this.vm.currentMile.set(this.currentMile());
      this.vm.unit.set(this.unit());
      this.vm.avgSpeedMph.set(this.avgSpeedMph());
      this.vm.riderPowerWatts.set(this.riderPowerWatts());
      this.vm.passesInput.set(this.passesInput());
      this.vm.climbsInput.set(this.climbsInput());
    });
  }

  formatKmFromMiles(miles: number): string {
    return (miles * KM_PER_MILE).toFixed(1);
  }

  handleScrubEvent(event: MouseEvent | TouchEvent, isPinnedAction = false): void {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;

    const rect = target.getBoundingClientRect();
    // Guard against zero-width hidden/unmeasured containers (div-by-zero NaN)
    if (!rect || rect.width <= 0) return;

    let clientX = 0;
    if ('touches' in event && event.touches.length > 0) {
      clientX = event.touches[0].clientX;
    } else if ('clientX' in event) {
      clientX = event.clientX;
    } else {
      return;
    }

    this.vm.handleScrubRatio((clientX - rect.left) / rect.width, isPinnedAction);
  }

  handleMouseMove(event: MouseEvent): void {
    if (this.vm.isPinned() && event.buttons !== 1) return;
    this.handleScrubEvent(event, event.buttons === 1);
  }

  handleClick(event: MouseEvent): void {
    this.handleScrubEvent(event, true);
  }

  handleTouchStart(event: TouchEvent): void {
    this.handleScrubEvent(event, true);
  }

  handleTouchMove(event: TouchEvent): void {
    this.handleScrubEvent(event, true);
  }

  onMouseLeave(): void {
    if (!this.vm.isPinned()) {
      this.vm.clearScrub();
    }
  }

  jumpToMile(mile: number): void {
    this.selectMile.emit(mile);
    this.vm.clearScrub(true);
  }
}
