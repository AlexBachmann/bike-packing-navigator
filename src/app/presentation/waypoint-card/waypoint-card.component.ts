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

  readonly openStatusBadge = computed<{ label: string; badgeClass: string } | null>(() => {
    const status = this.waypoint().openStatus;
    if (!status || status.status === 'unknown') return null;
    switch (status.status) {
      case 'open':
        return {
          label: status.label || 'Open',
          badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
        };
      case 'closing_soon':
        return {
          label: status.label || 'Closing Soon',
          badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        };
      case 'closed':
        return {
          label: status.label || 'Closed',
          badgeClass: 'bg-slate-700/60 text-slate-300 border-slate-600'
        };
      case 'closed_temporarily':
        return {
          label: 'CLOSED_TEMPORARILY',
          badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40'
        };
      case 'closed_permanently':
        return {
          label: 'CLOSED_PERMANENTLY',
          badgeClass: 'bg-rose-900/50 text-rose-200 border-rose-500/60'
        };
      default:
        return null;
    }
  });

  readonly showWaterBadges = computed(() => {
    const wp = this.waypoint();
    return wp.category === 'water' || !!wp.waterSafetyLabel || !!wp.source_type;
  });

  readonly sourceTypeLabel = computed(() => {
    const raw = this.waypoint().source_type;
    if (!raw) return null;
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  });
}
