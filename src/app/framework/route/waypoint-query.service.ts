import { Injectable, inject } from '@angular/core';
import {
  BailoutTownInfo,
  WaypointViewModel,
  isSelfServiceWaschsalon
} from '../../data/models/waypoint.model';
import { formatDurationHours, KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';
import { evaluatePlaceOpenStatus } from '../../data/math/opening-hours';
import { isPhysicsPaceMode } from '../../data/models/settings.model';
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

    const isPowerMode = isPhysicsPaceMode(this.settings.paceMode());
    const effectiveSpeed = Math.max(1.0, avgSpeedMph);
    const nowMs = Date.now();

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

      let etaRangeLabel: string | undefined;
      let etaP10Hours: number | undefined;
      let etaP90Hours: number | undefined;
      if (
        isPowerMode &&
        distanceAheadKm >= 5 &&
        estimatedHours >= 0.35 &&
        typeof this.etaPhysics.calculateEtaWithUncertainty === 'function'
      ) {
        const band = this.etaPhysics.calculateEtaWithUncertainty(currentMile, p.route_mile);
        etaRangeLabel = band.label;
        etaP10Hours = band.p10Seconds / 3600;
        etaP90Hours = band.p90Seconds / 3600;
      }

      const arrivalDate = new Date(nowMs + estimatedHours * 3600_000);
      const openStatus = evaluatePlaceOpenStatus(p, arrivalDate);

      const isWater = p.category === 'water';
      const isWaterTreatmentRequired = isWater ? p.treatment_required === true : false;
      const isWaterSeasonal = isWater ? (p.reliability || '').toLowerCase() === 'seasonal' : false;
      let waterSafetyLabel: string | undefined;
      if (isWaterTreatmentRequired && isWaterSeasonal) {
        waterSafetyLabel = 'Seasonal · Filter/Boil';
      } else if (isWaterTreatmentRequired) {
        waterSafetyLabel = 'Filter/Boil';
      } else if (isWaterSeasonal) {
        waterSafetyLabel = 'Seasonal';
      }

      return {
        ...p,
        distanceAheadMiles,
        distanceAheadKm,
        estimatedHours,
        estimatedTimeFormatted: formatDurationHours(estimatedHours),
        ...(etaRangeLabel ? { etaRangeLabel, etaP10Hours, etaP90Hours } : {}),
        openStatus,
        waterSafetyLabel,
        isWaterTreatmentRequired,
        isWaterSeasonal
      };
    });
  }

  /**
   * Finds the nearest bailout town searching BOTH ahead and behind the current mile marker.
   * Ranks candidates by total estimated travel distance (along-route delta + off-route spur).
   */
  findNearestBailoutTown(currentMile: number): BailoutTownInfo | null {
    const towns = this.loader.places().filter((p) => p.category === 'town');
    if (towns.length === 0) return null;

    let best: BailoutTownInfo | null = null;
    for (const place of towns) {
      const townMile = place.route_mile ?? 0;
      const signedDeltaMiles = townMile - currentMile;
      const routeDeltaMiles = Math.abs(signedDeltaMiles);
      const routeDeltaKm = routeDeltaMiles * KM_PER_MILE;
      const offRouteKm = Math.max(0, place.distance_to_trail_km || 0);
      const offRouteMiles = offRouteKm * MILES_PER_KM;
      const estimatedDetourKm = routeDeltaKm + offRouteKm;
      const estimatedDetourMiles = routeDeltaMiles + offRouteMiles;
      const direction: BailoutTownInfo['direction'] =
        Math.abs(signedDeltaMiles) < 0.05 ? 'at' : signedDeltaMiles > 0 ? 'ahead' : 'behind';

      if (!best || estimatedDetourKm < best.estimatedDetourKm) {
        best = {
          place,
          routeDeltaKm,
          routeDeltaMiles,
          direction,
          offRouteKm,
          offRouteMiles,
          estimatedDetourKm,
          estimatedDetourMiles
        };
      }
    }

    return best;
  }
}
