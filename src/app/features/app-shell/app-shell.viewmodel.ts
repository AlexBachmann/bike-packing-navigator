import { Injectable, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  AVAILABLE_CATEGORIES,
  CategoryItem,
  MAJOR_MILESTONES,
  Milestone,
  getCategoryBadge
} from '../../data/models/waypoint.model';
import { NavigationTab, SmartPowerWindowMinutes } from '../../data/models/settings.model';
import { KM_PER_MILE, MILES_PER_KM, FEET_PER_METER } from '../../data/math/units';
import { parseGpxXml } from '../../data/math/gpx-io';
import { RouteDataPackage, RouteSummary } from '../../data/models/route.model';
import { BailoutTownInfo } from '../../data/models/waypoint.model';
import { ClipboardHapticsService } from '../../system/hardware/clipboard-haptics.service';
import { FileIoService } from '../../system/hardware/file-io.service';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { OfflineRouteDbService } from '../../system/storage/offline-route-db.service';
import { AnalyticsService } from '../../framework/analytics/analytics.service';
import { WakeLockService } from '../../framework/hardware/wake-lock.service';
import { GeolocationService } from '../../framework/navigation/geolocation.service';
import { GpsSimulatorService } from '../../framework/navigation/gps-simulator.service';
import { DeadReckoningService } from '../../framework/navigation/dead-reckoning.service';
import {
  ClimbAttemptTrackerService,
  PositionUpdateSource
} from '../../framework/navigation/climb-attempt-tracker.service';
import { RiderTelemetryService } from '../../framework/navigation/rider-telemetry.service';
import { ToastService } from '../../framework/notifications/toast.service';
import { SmartPowerService } from '../../framework/physics/smart-power.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { RouteManifestService } from '../../framework/route/route-manifest.service';
import { SettingsService } from '../../framework/settings/settings.service';

/**
 * Single source of truth for top-level app shell state:
 * - active route selection / offline guard toasts
 * - canonical `currentMile` synchronized with GPS and GPS simulator
 * - waypoint category filters (with long-press timer cleanup) & search
 * - header collapse, weather modal, route selector modal
 * - privacy-safe broad location analytics context
 */
@Injectable({
  providedIn: 'root'
})
export class AppShellViewModel implements OnDestroy {
  readonly routeService = inject(RouteDataService);
  readonly settings = inject(SettingsService);
  readonly manifestService = inject(RouteManifestService);
  readonly toastService = inject(ToastService);
  readonly networkStatus = inject(NetworkStatusService);
  readonly offlineStorage = inject(OfflineRouteDbService);
  readonly wakeLock = inject(WakeLockService);
  readonly analytics = inject(AnalyticsService);
  readonly deadReckoning = inject(DeadReckoningService);
  readonly geolocation = inject(GeolocationService);
  readonly gpsSimulator = inject(GpsSimulatorService);
  readonly climbTracker = inject(ClimbAttemptTrackerService);
  readonly riderTelemetry = inject(RiderTelemetryService);
  readonly smartPower = inject(SmartPowerService);
  private readonly haptics = inject(ClipboardHapticsService);
  private readonly fileIo = inject(FileIoService);

  readonly activeRouteId = this.manifestService.activeRouteId;
  readonly activeRouteSummary = this.manifestService.activeRouteSummary;

  readonly showWeatherModal = signal<boolean>(false);
  readonly showRouteModal = signal<boolean>(false);
  readonly showMilestonesDrawer = signal<boolean>(false);

  readonly currentMile = signal<number>(
    this.settings.getLocationForRoute(this.manifestService.activeRouteId())
  );
  readonly avgSpeedMph = this.settings.avgSpeedMph;
  readonly unit = this.settings.distanceUnit;
  readonly riderPowerWatts = this.settings.riderPowerWatts;
  readonly effectivePowerWatts = this.settings.effectivePowerWatts;
  readonly smartPowerEstimate = this.settings.smartPowerEstimate;
  readonly smartPowerWindowMinutes = this.settings.smartPowerWindowMinutes;
  readonly paceMode = this.settings.paceMode;
  readonly displaySpeed = this.settings.displaySpeed;
  readonly speedUnit = this.settings.speedUnit;
  readonly activeTab = this.settings.activeTab;
  readonly searchQuery = signal<string>('');
  readonly gpsState = this.geolocation.gpsState;

  readonly isHeaderCollapsed = signal<boolean>(false);
  private lastScrollY = 0;
  private manualToggleTime = 0;

  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressFired = false;
  private pointerStartX = 0;
  private pointerStartY = 0;
  readonly holdingCategory = signal<string | null>(null);

  readonly availableCategories: CategoryItem[] = AVAILABLE_CATEGORIES;
  readonly selectedCategories = signal<Set<string>>(
    this.resolveInitialCategories()
  );

  readonly majorMilestones = computed<Milestone[]>(() => {
    const list = this.routeService.milestones();
    return list.length ? list : MAJOR_MILESTONES;
  });

  readonly nearestBailoutTown = computed<BailoutTownInfo | null>(() => {
    return this.routeService.findNearestBailoutTown(this.currentMile());
  });

  readonly waypointsAhead = computed(() => {
    const mile = this.currentMile();
    const speed = this.avgSpeedMph();
    const filters = this.selectedCategories();
    const query = this.searchQuery().toLowerCase().trim();

    let list = this.routeService.calculateWaypointsAhead(mile, speed, filters, 80);

    if (query) {
      list = list.filter(
        (w) =>
          w.name.toLowerCase().includes(query) ||
          (w.town && w.town.toLowerCase().includes(query)) ||
          w.type.toLowerCase().includes(query)
      );
    }
    return list;
  });

  readonly nextTown = computed(() => {
    const mile = this.currentMile();
    const all = this.routeService.places();
    return all.find(
      (p) => (p.category === 'town' || p.type === 'locality') && p.route_mile > mile + 0.5
    );
  });

  readonly nextBikeShop = computed(() => {
    const mile = this.currentMile();
    const all = this.routeService.places();
    return all.find((p) => p.category === 'bike_shop' && p.route_mile > mile + 0.1);
  });

  private unsubscribeLocationUpdate: (() => void) | null = null;
  private unsubscribeSimStep: (() => void) | null = null;
  private previousSimRunning = false;

  constructor() {
    effect(() => {
      this.updateBroadLocation();
    });

    this.unsubscribeLocationUpdate = this.geolocation.onLocationUpdate((mile: number) => {
      this.setMile(mile, 'gps');
    });

    if (typeof this.gpsSimulator.onSimulatedStep === 'function') {
      this.unsubscribeSimStep = this.gpsSimulator.onSimulatedStep((step) => {
        this.setMile(step.mile, 'simulator', step.clockMs);
      });
    }

    // Single source of truth for simulator -> currentMile synchronization across all views.
    effect(() => {
      const isRunning = this.gpsSimulator.running();
      const simMile = this.gpsSimulator.simulatedMile();
      const simClockMs =
        typeof this.gpsSimulator.simulatedClockMs === 'function'
          ? this.gpsSimulator.simulatedClockMs()
          : undefined;
      const validClock = simClockMs && simClockMs > 0 ? simClockMs : undefined;
      untracked(() => {
        if (isRunning) {
          this.setMile(simMile, 'simulator', validClock);
        } else if (this.previousSimRunning) {
          // Stopping/pausing preserves active climb progress until explicit manual scrub/reset.
          this.setMile(simMile, 'simulator', validClock);
        }
        this.previousSimRunning = isRunning;
      });
    });

    // Keep simulator trackpoints synchronized when route or guidance track changes.
    effect(() => {
      const points = this.routeService.trackPoints();
      const guidance = this.routeService.guidanceTrackPoints();
      const effectivePoints = guidance.length >= 2 ? guidance : points;
      if (effectivePoints.length >= 2) {
        untracked(() => {
          if (!this.gpsSimulator.running()) {
            this.gpsSimulator.setTrackPoints(effectivePoints);
          }
        });
      }
    });
  }

  init(): void {
    void this.riderTelemetry.init();
    this.manifestService.loadManifest().subscribe(() => {
      const activeId = this.manifestService.activeRouteId();
      if (activeId) {
        this.routeService.loadRoute(activeId);
        const savedLocation = this.settings.getLocationForRoute(activeId);
        if (savedLocation > 0) {
          this.setMile(savedLocation, 'restore');
        }
        const summary = this.manifestService.activeRouteSummary();
        this.analytics.trackRouteLoaded(
          activeId,
          summary?.name || activeId,
          summary?.totalDistanceMiles || 0
        );
        this.analytics.trackPageView(summary?.name || activeId, '/' + activeId);
      }
    });
  }

  ngOnDestroy(): void {
    this.cancelCategoryPress();
    this.unsubscribeLocationUpdate?.();
    this.unsubscribeLocationUpdate = null;
    this.unsubscribeSimStep?.();
    this.unsubscribeSimStep = null;
    this.geolocation.stopTracking();
  }

  handleScroll(currentY: number): void {
    const diff = currentY - this.lastScrollY;
    if (Date.now() - this.manualToggleTime < 600) {
      this.lastScrollY = currentY;
      return;
    }

    if (currentY <= 15) {
      this.isHeaderCollapsed.set(false);
    } else if (diff > 5) {
      this.isHeaderCollapsed.set(true);
    } else if (diff < -10) {
      this.isHeaderCollapsed.set(false);
    }
    this.lastScrollY = currentY;
  }

  toggleHeaderCollapse(): void {
    this.manualToggleTime = Date.now();
    this.isHeaderCollapsed.update((v) => !v);
  }

  toggleMilestonesDrawer(): void {
    this.showMilestonesDrawer.update((v) => !v);
  }

  switchTab(tab: NavigationTab): void {
    this.settings.setActiveTab(tab);
    this.analytics.trackTabChanged(tab);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    this.isHeaderCollapsed.set(false);
    if (this.gpsState().enabled) {
      this.geolocation.startGpsInterval();
    }
  }

  adjustPower(delta: number): void {
    this.settings.adjustPower(delta);
  }

  adjustSpeed(delta: number): void {
    this.settings.adjustSpeed(delta);
  }

  togglePaceMode(): void {
    this.settings.togglePaceMode();
  }

  setSmartPowerWindowMinutes(minutes: SmartPowerWindowMinutes): void {
    this.settings.setSmartPowerWindowMinutes(minutes);
  }

  toggleSmartPowerWindow(): void {
    const next: SmartPowerWindowMinutes = this.smartPowerWindowMinutes() === 60 ? 30 : 60;
    this.settings.setSmartPowerWindowMinutes(next);
  }

  async selectRoute(routeId: string | null): Promise<boolean> {
    if (this.gpsState().enabled) {
      this.geolocation.stopTracking();
    }
    if (this.gpsSimulator.running()) {
      this.gpsSimulator.stop();
    }

    const result = await this.manifestService.selectRoute(routeId);
    if (!result.ok) {
      if (result.message) {
        this.toastService.showWarning(result.message);
      }
      return false;
    }

    if (routeId) {
      this.routeService.loadRoute(routeId);
      const summary = this.manifestService.activeRouteSummary();
      this.analytics.trackRouteLoaded(
        routeId,
        summary?.name || routeId,
        summary?.totalDistanceMiles || 0
      );
      this.analytics.trackPageView(summary?.name || routeId, '/' + routeId);
    } else {
      this.routeService.unloadRoute();
    }

    this.setMile(0);
    return true;
  }

  setMile(mile: number, source: PositionUpdateSource = 'manual', timestampMs?: number): void {
    const safeMile = Number.isFinite(mile) ? mile : 0;
    const total = this.routeService.totalDistanceMiles > 0
      ? this.routeService.totalDistanceMiles
      : Infinity;
    const clamped = Math.max(0, Math.min(total, Math.round(safeMile * 1_000_000) / 1_000_000));
    this.currentMile.set(clamped);

    const activeRouteId = this.manifestService.activeRouteId();
    this.settings.saveLocation(activeRouteId, clamped);

    this.climbTracker.onPositionUpdate({
      routeId: activeRouteId,
      mile: clamped,
      source,
      climbs: this.routeService.climbs(),
      timestampMs
    });

    if (source === 'manual' && typeof this.riderTelemetry.clearSimulated === 'function') {
      // Any explicit jump/reset abandons synthetic simulation telemetry cleanly
      this.riderTelemetry.clearSimulated();
    }

    const simMile = this.gpsSimulator.simulatedMile();
    const threshold = this.gpsSimulator.running() ? 0.05 : 1e-4;
    if (Math.abs(clamped - simMile) > threshold) {
      this.gpsSimulator.seek(clamped);
    }
  }

  adjustMile(delta: number): void {
    const total = this.routeService.totalDistanceMiles > 0
      ? this.routeService.totalDistanceMiles
      : 2679.2;
    const next = Math.max(0, Math.min(total, Math.round((this.currentMile() + delta) * 1_000_000) / 1_000_000));
    this.setMile(next);
  }

  stepLocation(deltaInUnit: number): void {
    if (this.gpsState().enabled) {
      this.geolocation.stopTracking();
    }

    if (this.unit() === 'miles') {
      const total = this.routeService.totalDistanceMiles > 0
        ? this.routeService.totalDistanceMiles
        : 2679.2;
      const nextMiles = Math.max(0, Math.min(total, Math.round((this.currentMile() + deltaInUnit) * 10) / 10));
      this.setMile(nextMiles);
    } else {
      const currentKm = Math.round(this.currentMile() * KM_PER_MILE * 10) / 10;
      const totalKm =
        this.routeService.totalDistanceKm ||
        (this.routeService.totalDistanceMiles * KM_PER_MILE) ||
        4311.8;
      const nextKm = Math.max(0, Math.min(totalKm, Math.round((currentKm + deltaInUnit) * 10) / 10));
      this.setMile(nextKm * MILES_PER_KM);
    }
  }

  onSliderChange(valueInUnit: number): void {
    if (this.gpsState().enabled) {
      this.geolocation.stopTracking();
    }
    this.setMile(this.unit() === 'miles' ? valueInUnit : valueInUnit * MILES_PER_KM);
  }

  selectMileFromUser(mile: number): void {
    if (this.gpsState().enabled) {
      this.geolocation.stopTracking();
    }
    this.setMile(mile);
  }

  async importCustomGpxFile(file: File): Promise<string | null> {
    try {
      const xml = await this.fileIo.readTextFile(file);
      const fallbackName = file.name.replace(/\.gpx$/i, '').trim() || 'Custom GPX Route';
      const parsed = parseGpxXml(xml);
      if (!parsed.trackPoints || parsed.trackPoints.length < 2) {
        this.toastService.showError('GPX file must contain at least 2 track points.');
        return null;
      }

      const routeName = (parsed.name && parsed.name.trim()) ? parsed.name.trim() : fallbackName;
      const slug = routeName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'custom';
      const routeId = `custom-${slug}-${Date.now().toString(36)}`;
      const badge = routeName
        .split(/\s+/)
        .map((w) => w[0] || '')
        .join('')
        .toUpperCase()
        .slice(0, 3) || 'GPX';
      const firstPt = parsed.trackPoints[0];

      const summary: RouteSummary = {
        id: routeId,
        name: routeName,
        shortName: badge,
        badge,
        startLocation: 'Custom GPX Start',
        endLocation: 'Custom GPX Finish',
        totalDistanceMiles: Math.round(parsed.totalMiles * 10) / 10,
        totalDistanceKm: Math.round(parsed.totalKm * 10) / 10,
        elevationGainFt: Math.round(parsed.elevationGainM * FEET_PER_METER),
        elevationGainM: Math.round(parsed.elevationGainM),
        elevationLossMeters: Math.round(parsed.elevationLossM),
        lowestElevationMeters: Math.round(parsed.lowestEleM),
        highestElevationMeters: Math.round(parsed.highestEleM),
        highestElevationFeet: Math.round(parsed.highestEleM * FEET_PER_METER),
        iconicCheckpoints: parsed.milestones.slice(0, 4).map((m) => m.name),
        description: `Imported custom GPX route (${parsed.trackPoints.length.toLocaleString()} track points).`,
        startCoordinates: [firstPt[0], firstPt[1]],
        bounds: parsed.bounds,
        isCustom: true
      };

      const pkg: RouteDataPackage = {
        routeId,
        track: {
          total_km: parsed.totalKm,
          total_miles: parsed.totalMiles,
          points: parsed.trackPoints
        },
        places: [],
        surfaces: [],
        climbs: parsed.climbs,
        passes: parsed.passes,
        milestones: parsed.milestones,
        cachedAt: Date.now()
      };

      await this.manifestService.registerCustomRoute(summary, pkg);
      this.toastService.showSuccess(`Imported "${routeName}" (${summary.totalDistanceMiles} mi).`);
      await this.selectRoute(routeId);
      return routeId;
    } catch (err: any) {
      this.toastService.showError(`GPX import failed: ${err?.message || err}`);
      return null;
    }
  }

  selectOnlyCategory(category: string): void {
    const next = new Set([category]);
    this.selectedCategories.set(next);
    this.settings.setPersistedCategories(Array.from(next));
  }

  handleCategoryPointerDown(category: string, event: PointerEvent): void {
    if (event.button !== 0) return;

    this.longPressFired = false;
    this.holdingCategory.set(category);
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;

    this.clearLongPressTimer();
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      this.longPressFired = true;
      this.holdingCategory.set(null);
      this.deselectOrToggleCategory(category);
    }, 1000);
  }

  handleCategoryPointerMove(event: PointerEvent): void {
    if (!this.longPressTimer) return;
    const dx = Math.abs(event.clientX - this.pointerStartX);
    const dy = Math.abs(event.clientY - this.pointerStartY);
    if (dx > 8 || dy > 8) {
      this.cancelCategoryPress();
    }
  }

  handleCategoryPointerUp(): void {
    this.clearLongPressTimer();
    this.holdingCategory.set(null);
  }

  cancelCategoryPress(): void {
    this.clearLongPressTimer();
    this.holdingCategory.set(null);
  }

  handleCategoryClick(category: string, event: MouseEvent): void {
    event.preventDefault();
    if (this.longPressFired) {
      this.longPressFired = false;
      return;
    }
    this.selectOnlyCategory(category);
  }

  deselectOrToggleCategory(category: string): void {
    const current = new Set(this.selectedCategories());
    if (current.has(category)) {
      current.delete(category);
    } else {
      current.add(category);
    }
    this.selectedCategories.set(current);
    this.settings.setPersistedCategories(Array.from(current));
    this.analytics.trackCategoryFiltered(category, current.size);
    this.haptics.vibrate(50);
  }

  toggleCategory(category: string): void {
    this.deselectOrToggleCategory(category);
  }

  toggleAllCategories(): void {
    if (this.selectedCategories().size === this.availableCategories.length) {
      this.selectedCategories.set(new Set());
      this.settings.setPersistedCategories([]);
    } else {
      const all = this.availableCategories.map((c) => c.key);
      this.selectedCategories.set(new Set(all));
      this.settings.setPersistedCategories(all);
    }
  }

  selectAllCategories(): void {
    const all = this.availableCategories.map((c) => c.key);
    this.selectedCategories.set(new Set(all));
    this.settings.setPersistedCategories(all);
  }

  getCategoryBadge(category: string): { icon: string; label: string; badgeClass: string } {
    return getCategoryBadge(category);
  }

  toggleGps(): void {
    this.geolocation.toggleTracking();
  }

  startGpsTracking(): void {
    this.geolocation.startTracking();
  }

  stopGpsTracking(): void {
    this.geolocation.stopTracking();
  }

  retryGps(): void {
    this.geolocation.startTracking();
  }

  dismissGpsAlert(): void {
    this.geolocation.dismissAlert();
  }

  clearGpsError(): void {
    this.geolocation.clearError();
  }

  simulateGpsLocation(lat: number, lon: number): void {
    this.geolocation.simulateGpsLocation(lat, lon);
  }

  private clearLongPressTimer(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private resolveInitialCategories(): Set<string> {
    const persisted = this.settings.persistedCategories();
    if (Array.isArray(persisted)) {
      const allowed = new Set<string>(AVAILABLE_CATEGORIES.map((c) => c.key));
      return new Set(persisted.filter((c) => allowed.has(c)));
    }
    return new Set(AVAILABLE_CATEGORIES.map((c) => c.key));
  }

  updateBroadLocation(): void {
    const activeRoute = this.manifestService.activeRouteId();
    if (!activeRoute) {
      this.analytics.setBroadLocation({});
      return;
    }

    const mile = this.currentMile();
    const allPlaces = this.routeService.places();

    const lower = Math.floor(mile / 50) * 50;
    const upper = lower + 50;
    const mileBucket = `${lower}-${upper}mi`;

    let nearestTown = '';
    let routeState = '';
    let minDiff = Infinity;

    for (const p of allPlaces) {
      const diff = Math.abs(p.route_mile - mile);
      if ((p.category === 'town' || p.type === 'locality' || p.town) && diff < minDiff) {
        minDiff = diff;
        nearestTown = p.town || p.name;
        if (p.province_state) {
          routeState = p.province_state;
        }
      }
    }

    if (!routeState) {
      let placeMinDiff = Infinity;
      for (const p of allPlaces) {
        const diff = Math.abs(p.route_mile - mile);
        if (p.province_state && diff < placeMinDiff) {
          placeMinDiff = diff;
          routeState = p.province_state;
        }
      }
    }

    let approxLat: number | undefined;
    let approxLng: number | undefined;
    let geoGrid: string | undefined;

    const gps = this.gpsState();
    if (gps.enabled && gps.latitude !== null && gps.longitude !== null) {
      approxLat = Math.round(gps.latitude * 10) / 10;
      approxLng = Math.round(gps.longitude * 10) / 10;
      geoGrid = `${approxLat},${approxLng}`;
    } else {
      const points = this.routeService.trackPoints();
      if (points && points.length > 0) {
        let closestPt = points[0];
        let closestDist = Math.abs(closestPt[4] - mile);
        for (let i = 1; i < points.length; i++) {
          const dist = Math.abs(points[i][4] - mile);
          if (dist < closestDist) {
            closestDist = dist;
            closestPt = points[i];
          }
        }
        approxLat = Math.round(closestPt[0] * 10) / 10;
        approxLng = Math.round(closestPt[1] * 10) / 10;
        geoGrid = `${approxLat},${approxLng}`;
      }
    }

    this.analytics.setBroadLocation({
      route_state: routeState || undefined,
      nearest_town: nearestTown ? `Near ${nearestTown}` : undefined,
      mile_bucket: mileBucket,
      approx_lat: approxLat,
      approx_lng: approxLng,
      geo_grid: geoGrid
    });
  }
}
