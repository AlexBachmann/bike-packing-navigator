import { Injectable, inject, OnDestroy } from '@angular/core';
import { BailoutTownInfo, WaypointViewModel, ProjectionResult } from '../../data/models/waypoint.model';
import { RouteTrack } from '../../data/models/route.model';
import { EtaPhysicsService } from '../physics/eta-physics.service';
import { EmpiricalDataService } from '../empirical/empirical-data.service';
import { SettingsService } from '../settings/settings.service';
import { RouteManifestService } from './route-manifest.service';
import { OfflineRouteDbService } from '../../system/storage/offline-route-db.service';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { RouteLoaderService } from './route-loader.service';
import { RouteProjectionService } from './route-projection.service';
import { WaypointQueryService } from './waypoint-query.service';

export type RouteTrackData = RouteTrack;

@Injectable({
  providedIn: 'root'
})
export class RouteDataService implements OnDestroy {
  private readonly loader = inject(RouteLoaderService);
  private readonly projection = inject(RouteProjectionService);
  private readonly waypointQuery = inject(WaypointQueryService);

  readonly etaPhysics = inject(EtaPhysicsService);
  readonly empirical = inject(EmpiricalDataService);
  readonly settings = inject(SettingsService);
  readonly manifestService = inject(RouteManifestService);
  readonly offlineStorage = inject(OfflineRouteDbService);
  readonly networkStatus = inject(NetworkStatusService);

  readonly places = this.loader.places;
  readonly trackPoints = this.loader.trackPoints;
  readonly guidanceTrackPoints = this.loader.guidanceTrackPoints;
  readonly hasGuidanceTrack = this.loader.hasGuidanceTrack;
  readonly climbs = this.loader.climbs;
  readonly passes = this.loader.passes;
  readonly milestones = this.loader.milestones;
  readonly turns = this.loader.turns;
  readonly corridorGeoJson = this.loader.corridorGeoJson;
  readonly elevationLossMeters = this.loader.elevationLossMeters;
  readonly lowestElevationMeters = this.loader.lowestElevationMeters;

  readonly activeRouteId = this.loader.activeRouteId;
  readonly totalMilesSignal = this.loader.totalMilesSignal;
  readonly totalKmSignal = this.loader.totalKmSignal;
  readonly isLoading = this.loader.isLoading;
  readonly isTrackLoading = this.loader.isTrackLoading;
  readonly error = this.loader.error;

  get totalDistanceMiles(): number {
    return this.loader.totalDistanceMiles;
  }

  get totalDistanceKm(): number {
    return this.loader.totalDistanceKm;
  }

  ngOnDestroy(): void {
    this.loader.unloadRoute();
  }

  loadRoute(routeId: string): void {
    this.loader.loadRoute(routeId);
  }

  loadTurns(routeId: string): void {
    this.loader.loadTurns(routeId);
  }

  loadGuidanceTrack(routeId: string): Promise<void> {
    return this.loader.loadGuidanceTrack(routeId);
  }

  loadWaterAccess(routeId: string): Promise<void> {
    return this.loader.loadWaterAccess(routeId);
  }

  unloadRoute(): void {
    this.loader.unloadRoute();
  }

  projectOntoRoute(lat: number, lon: number): ProjectionResult | null {
    return this.projection.projectOntoRoute(lat, lon);
  }

  calculateWaypointsAhead(
    currentMile: number,
    avgSpeedMph: number,
    filterCategories: Set<string> | null = null,
    limit: number = 50
  ): WaypointViewModel[] {
    return this.waypointQuery.calculateWaypointsAhead(currentMile, avgSpeedMph, filterCategories, limit);
  }

  findNearestBailoutTown(currentMile: number): BailoutTownInfo | null {
    return this.waypointQuery.findNearestBailoutTown(currentMile);
  }
}
