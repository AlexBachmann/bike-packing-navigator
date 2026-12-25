import { Injectable, inject } from '@angular/core';
import { WaypointViewModel, isSelfServiceWaschsalon } from '../../data/models/waypoint.model';
import { formatDurationHours, KM_PER_MILE } from '../../data/math/units';
import { RouteLoaderService } from './route-loader.service';
import { SettingsService } from '../settings/settings.service';
import { EtaPhysicsService } from '../physics/eta-physics.service';

@Injectable({
  providedIn: 'root'
})
export class WaypointQueryService {
  private readonly loader = inject(RouteLoaderService);
  private readonly settings = inject(SettingsService);
  private readonly etaPhysics = inject(EtaPhysicsService);

  calculateWaypointsAhead(
    currentMile: number,
    avgSpeedMph: number,
    filterCategories: Set<string> | null = null,
    limit: number = 50
  ): WaypointViewModel[] {
    const all = this.loader.places();
    if (!all.length) return [];

    const isPowerMode = this.settings.paceMode() === 'power';
    const effectiveSpeed = Math.max(1.0, avgSpeedMph);

    if (isPowerMode) {
      this.etaPhysics.cacheVersion();
    }

    const waypoints = all
      .filter((p) => {
        if (p.route_mile < currentMile - 0.2) return false;
        if (filterCategories && filterCategories.size > 0) {
          const isLaundry = p.category === 'laundromat' || p.category === 'laundry';
          if (isLaundry && !isSelfServiceWaschsalon(p.name)) {
            return false;
          }
          const hasDirectMatch = filterCategories.has(p.category);
          const isLaundryMatch =
            (filterCategories.has('laundromat') || filterCategories.has('laundry')) && isLaundry;
          const isWaterMatch =
            p.category === 'water' &&
            (filterCategories.has('water') ||
              filterCategories.has('grocery') ||
              filterCategories.has('gas_station') ||
              filterCategories.size >= 9);
          if (!hasDirectMatch && !isLaundryMatch && !isWaterMatch) {
            return false;
          }
        }
        return true;
      })
      .slice(0, limit);

    return waypoints.map((p) => {
      const distanceAheadMiles = Math.max(0, p.route_mile - currentMile);
      const distanceAheadKm = distanceAheadMiles * KM_PER_MILE;

      const estimatedHours = isPowerMode
        ? this.etaPhysics.calculateEtaSeconds(currentMile, p.route_mile) / 3600
        : distanceAheadMiles / effectiveSpeed;

      return {
        ...p,
        distanceAheadMiles,
        distanceAheadKm,
        estimatedHours,
        estimatedTimeFormatted: formatDurationHours(estimatedHours)
      };
    });
  }
}
