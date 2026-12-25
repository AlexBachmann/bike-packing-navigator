import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { WaypointViewModel } from '../../data/models/waypoint.model';
import { DistanceUnit } from '../../data/models/settings.model';
import { KM_PER_MILE } from '../../data/math/units';
import { WaypointCardComponent } from '../waypoint-card/waypoint-card.component';

@Component({
  selector: 'app-waypoints-list',
  standalone: true,
  imports: [FormsModule, WaypointCardComponent],
  templateUrl: './waypoints-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block'
  }
})
export class WaypointsListComponent {
  readonly waypoints = input.required<WaypointViewModel[]>();
  readonly unit = input<DistanceUnit>('miles');
  readonly currentMile = input.required<number>();
  readonly isLoading = input<boolean>(false);
  readonly error = input<string | null>(null);
  readonly searchQuery = model<string>('');

  readonly currentMarkerLabel = computed(() => {
    const mile = this.currentMile();
    if (this.unit() === 'km') {
      return `KM ${(mile * KM_PER_MILE).toFixed(1)}`;
    }
    return `Mile ${mile.toFixed(1)}`;
  });

  clearSearch(): void {
    this.searchQuery.set('');
  }
}
