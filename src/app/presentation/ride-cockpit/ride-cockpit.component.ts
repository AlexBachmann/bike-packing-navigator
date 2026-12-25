import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import { calculateDeflectionAngle, normalizeBearing } from '../../data/math/geo-math';
import { GpsState } from '../../data/models/waypoint.model';
import { MapLibreInstanceController } from '../../system/map/maplibre-instance.controller';
import { RideCockpitViewModel } from '../../features/ride-cockpit/ride-cockpit.viewmodel';
import { RideClimbMiniWidgetComponent } from './ride-climb-mini-widget.component';
import { RideOffCourseBannerComponent } from './ride-off-course-banner.component';
import { RideSimulatorModalComponent } from './ride-simulator-modal.component';
import { RideSpeedometerComponent } from './ride-speedometer.component';
import { RideTurnGuidanceBannerComponent } from './ride-turn-guidance-banner.component';
import { RideVectorDownloadCardComponent } from './ride-vector-download-card.component';

export const DEFAULT_3D_PITCH = 55;
export const MIN_3D_PITCH = 50;
export const MAX_3D_PITCH = 60;
export const MAX_CAMERA_ROTATION_SPEED_DEG_PER_SEC = 45;
export const RIDER_VERTICAL_ANCHOR_RATIO = 0.72;
export const LOWER_THIRD_TOP_PADDING = 264;
export const AUTO_RECENTER_DELAY_MS = 12_000;

@Component({
  selector: 'app-ride-cockpit',
  standalone: true,
  imports: [
    RideTurnGuidanceBannerComponent,
    RideOffCourseBannerComponent,
    RideClimbMiniWidgetComponent,
    RideSpeedometerComponent,
    RideSimulatorModalComponent,
    RideVectorDownloadCardComponent
  ],
  providers: [RideCockpitViewModel],
  templateUrl: './ride-cockpit.component.html',
  styleUrl: './ride-cockpit.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block w-full h-full relative'
  }
})
export class RideCockpitComponent implements AfterViewInit, OnDestroy {
  readonly vm = inject(RideCockpitViewModel);

  readonly currentMile = input<number>(0);
  readonly unit = input<'miles' | 'km'>('miles');
  readonly gpsState = input<GpsState | null>(null);

  readonly selectMile = output<number>();
  readonly enableGps = output<void>();

  readonly mapContainer = viewChild<ElementRef<HTMLDivElement>>('mapContainer');

  readonly cameraPitch = signal<number>(DEFAULT_3D_PITCH);
  readonly autoFollow = signal<boolean>(true);

  private readonly mapController = new MapLibreInstanceController();
  private autoRecenterTimer: ReturnType<typeof setTimeout> | null = null;
  private lastKnownHeading = 0;
  private currentCameraBearing: number | null = null;
  private lastCameraTimestamp = 0;
  private destroyed = false;

  constructor() {
    effect(() => {
      this.vm.bindInputs(this.currentMile(), this.unit(), this.gpsState());
    });

    effect(() => {
      const pos = this.vm.effectivePosition();
      if (!this.mapController.getMap() || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lon)) return;
      if (pos.lat === 0 && pos.lon === 0) return;

      untracked(() => {
        if (this.autoFollow()) {
          this.easeCameraToPosition(pos.lat, pos.lon, pos.heading, pos.speedKph);
        }
        this.mapController.updateDirectionalRiderMarker([pos.lon, pos.lat], pos.heading);
      });
    });

    effect(() => {
      const raw = this.vm.routeService.trackPoints();
      const guidance = this.vm.routeService.guidanceTrackPoints();
      const hasGuidance = this.vm.routeService.hasGuidanceTrack();
      if (!this.mapController.getMap()) return;

      untracked(() => {
        if (raw.length >= 2 || guidance.length >= 2) {
          this.mapController.runWhenStyleLoaded(() => {
            this.mapController.drawRouteLayers(raw, guidance, hasGuidance);
          });
        } else {
          this.mapController.clearRouteLayers();
        }
      });
    });

    effect(() => {
      const places = this.vm.routeService.places();
      const u = this.vm.unit();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        this.mapController.updatePoiMarkers(places, 'all', u);
      });
    });

    effect(() => {
      const breadcrumbs = this.vm.recordedPoints();
      if (!this.mapController.getMap()) return;
      untracked(() => {
        this.mapController.runWhenStyleLoaded(() => {
          this.mapController.setBreadcrumbTrail(breadcrumbs);
        });
      });
    });

    effect(() => {
      this.vm.settings.mapStyle();
      const routeId = this.vm.activeRouteId();
      const isCached = this.vm.isVectorCached();
      if (!this.mapController.getMap() || !routeId) return;

      untracked(() => {
        void this.applyStyle(routeId, isCached);
      });
    });

    effect(() => {
      const cached = this.vm.isVectorCached();
      const container = this.mapContainer()?.nativeElement;
      if (cached && container && !this.mapController.getMap()) {
        untracked(() => {
          void this.init3DMap(container);
        });
      }
    });
  }

  ngAfterViewInit(): void {
    if (typeof window === 'undefined') return;
    const container = this.mapContainer()?.nativeElement;
    if (!container) return;

    if (this.vm.isVectorCached()) {
      void this.init3DMap(container);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.clearAutoRecenterTimer();
    this.mapController.destroy();
    this.currentCameraBearing = null;
    this.lastCameraTimestamp = 0;
  }

  async onDownloadVector(): Promise<void> {
    const ok = await this.vm.downloadVectorMap();
    if (!ok || this.destroyed) return;

    const container = this.mapContainer()?.nativeElement;
    if (!this.mapController.getMap() && container) {
      await this.init3DMap(container);
    } else if (this.mapController.getMap()) {
      await this.applyStyle(this.vm.activeRouteId(), true);
    }
  }

  recenterCamera(): void {
    this.clearAutoRecenterTimer();
    this.autoFollow.set(true);
    const pos = this.vm.effectivePosition();
    this.easeCameraToPosition(pos.lat, pos.lon, pos.heading, pos.speedKph);
  }

  onMapDragStart(): void {
    this.autoFollow.set(false);
    this.scheduleAutoRecenter();
  }

  private scheduleAutoRecenter(): void {
    this.clearAutoRecenterTimer();
    this.autoRecenterTimer = setTimeout(() => {
      this.autoRecenterTimer = null;
      if (!this.destroyed) {
        this.recenterCamera();
      }
    }, AUTO_RECENTER_DELAY_MS);
  }

  private clearAutoRecenterTimer(): void {
    if (this.autoRecenterTimer !== null) {
      clearTimeout(this.autoRecenterTimer);
      this.autoRecenterTimer = null;
    }
  }

  setPitch(pitch: number): void {
    const clamped = this.vm.setPitch(pitch);
    this.cameraPitch.set(clamped);
    this.mapController.setPitch(clamped);
  }

  onToggleSimulation(): void {
    const stopMile = this.vm.toggleSimulation();
    if (stopMile !== null) {
      this.selectMile.emit(stopMile);
    }
  }

  onResetSimulation(): void {
    this.selectMile.emit(this.vm.resetSimulation());
  }

  getCameraPadding(): { top: number; bottom: number; left: number; right: number } {
    const containerHeight =
      this.mapContainer()?.nativeElement?.clientHeight ||
      this.mapController.getContainerHeight() ||
      0;
    const topPadding = containerHeight > 0
      ? Math.round(containerHeight * (2 * RIDER_VERTICAL_ANCHOR_RATIO - 1))
      : LOWER_THIRD_TOP_PADDING;
    return { top: Math.max(0, topPadding), bottom: 0, left: 0, right: 0 };
  }

  private async init3DMap(container: HTMLElement): Promise<void> {
    if (this.destroyed || !container.isConnected || this.mapController.getMap()) return;

    const pos = this.vm.effectivePosition();
    let initialCenter: [number, number] = [-105.0945, 39.4912];
    if (Number.isFinite(pos.lat) && Number.isFinite(pos.lon) && (pos.lat !== 0 || pos.lon !== 0)) {
      initialCenter = [pos.lon, pos.lat];
    } else {
      const pts = this.vm.routeService.trackPoints();
      if (pts.length > 0) {
        initialCenter = [pts[0][1], pts[0][0]];
      }
    }

    const initialHeading = Number.isFinite(pos.heading) ? normalizeBearing(pos.heading) : 0;
    this.lastKnownHeading = initialHeading;

    const style = await this.vm.resolveStyleSpec(this.vm.activeRouteId(), true);
    if (this.destroyed || !container.isConnected || this.mapController.getMap()) return;

    this.mapController.init({
      container,
      style,
      center: initialCenter,
      zoom: 16,
      pitch: DEFAULT_3D_PITCH,
      bearing: initialHeading,
      attributionControl: false,
      showNavigationControl: false,
      padding: this.getCameraPadding(),
      onDragStart: () => this.onMapDragStart(),
      onPopupJumpMile: (mile) => {
        this.selectMile.emit(mile);
        this.vm.gpsSimulator.seek(mile);
      },
      onReady: () => this.syncOverlays(true)
    });
  }

  private async applyStyle(routeId: string | null, isCached: boolean): Promise<void> {
    const spec = await this.vm.resolveStyleSpec(routeId, isCached);
    if (this.destroyed || !this.mapController.getMap()) return;

    this.mapController.removeRiderMarker();
    this.mapController.setStyleAndRun(spec, () => this.syncOverlays(false));
  }

  private syncOverlays(instantCamera: boolean): void {
    const raw = this.vm.routeService.trackPoints();
    const guidance = this.vm.routeService.guidanceTrackPoints();
    const hasGuidance = this.vm.routeService.hasGuidanceTrack();
    if (raw.length >= 2 || guidance.length >= 2) {
      this.mapController.drawRouteLayers(raw, guidance, hasGuidance);
    }

    const pos = this.vm.effectivePosition();
    if (Number.isFinite(pos.lat) && Number.isFinite(pos.lon) && (pos.lat !== 0 || pos.lon !== 0)) {
      this.mapController.updateDirectionalRiderMarker([pos.lon, pos.lat], pos.heading);
      if (instantCamera || this.autoFollow()) {
        this.easeCameraToPosition(pos.lat, pos.lon, pos.heading, pos.speedKph, instantCamera);
      }
    }

    this.mapController.updatePoiMarkers(this.vm.routeService.places(), 'all', this.vm.unit());
    this.mapController.setBreadcrumbTrail(this.vm.recordedPoints());
  }

  private easeCameraToPosition(
    lat: number,
    lon: number,
    heading: number,
    speedKph: number,
    instant = false
  ): void {
    if (!this.mapController.getMap() || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (lat === 0 && lon === 0) return;

    let targetBearing = heading;
    if ((!Number.isFinite(targetBearing) || (targetBearing === 0 && speedKph === 0)) && this.lastKnownHeading !== 0) {
      targetBearing = this.lastKnownHeading;
    } else if (Number.isFinite(targetBearing)) {
      targetBearing = normalizeBearing(targetBearing);
      this.lastKnownHeading = targetBearing;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.currentCameraBearing === null || instant || this.lastCameraTimestamp === 0) {
      this.currentCameraBearing = targetBearing;
      this.lastCameraTimestamp = now;
    }

    const clampedPitch = Math.max(MIN_3D_PITCH, Math.min(MAX_3D_PITCH, this.cameraPitch()));
    const padding = this.getCameraPadding();
    const deflection = calculateDeflectionAngle(this.currentCameraBearing, targetBearing);

    if (speedKph > 0) {
      if (instant) {
        this.currentCameraBearing = targetBearing;
      } else {
        const deltaSec = Math.max(0.001, Math.min(1.0, (now - this.lastCameraTimestamp) / 1000));
        const maxTurn = MAX_CAMERA_ROTATION_SPEED_DEG_PER_SEC * deltaSec;
        this.currentCameraBearing = Math.abs(deflection) <= maxTurn
          ? targetBearing
          : normalizeBearing(this.currentCameraBearing + Math.sign(deflection) * maxTurn);
      }
      this.lastCameraTimestamp = now;
      this.mapController.jumpTo({
        center: [lon, lat],
        bearing: this.currentCameraBearing,
        pitch: clampedPitch,
        padding
      });
    } else {
      this.lastCameraTimestamp = now;
      this.currentCameraBearing = targetBearing;
      if (instant) {
        this.mapController.jumpTo({ center: [lon, lat], bearing: targetBearing, pitch: clampedPitch, padding });
      } else {
        const maxDurationMs = (360 / MAX_CAMERA_ROTATION_SPEED_DEG_PER_SEC) * 1000;
        const duration = Math.max(
          50,
          Math.min(maxDurationMs, (Math.abs(deflection) / MAX_CAMERA_ROTATION_SPEED_DEG_PER_SEC) * 1000)
        );
        this.mapController.easeTo({ center: [lon, lat], bearing: targetBearing, pitch: clampedPitch, padding, duration });
      }
    }
  }
}
