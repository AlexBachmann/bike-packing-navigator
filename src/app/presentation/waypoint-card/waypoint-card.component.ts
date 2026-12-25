import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { WaypointViewModel, getCategoryBadge } from '../../data/models/waypoint.model';
import { DistanceUnit } from '../../data/models/settings.model';
import { MILES_PER_KM } from '../../data/math/units';

@Component({
  selector: 'app-waypoint-card',
  standalone: true,
  templateUrl: './waypoint-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block'
  }
})
export class WaypointCardComponent {
  readonly waypoint = input.required<WaypointViewModel>();
  readonly unit = input<DistanceUnit>('miles');

  readonly categoryBadge = computed(() => getCategoryBadge(this.waypoint().category));
  readonly offRouteMiles = computed(() =>
    (this.waypoint().distance_to_trail_km * MILES_PER_KM).toFixed(1)
  );
}
