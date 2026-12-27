import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { GpsState, Place } from '../../data/models/waypoint.model';
import { SimulatorMode } from '../../data/models/ride-cockpit.model';
import { RouteSummary } from '../../data/models/route.model';
import { KM_PER_MILE, MILES_PER_KM } from '../../data/math/units';
import { AppShellViewModel } from '../../features/app-shell/app-shell.viewmodel';
import { WeatherForecastViewModel } from '../../features/weather/weather-forecast.viewmodel';
import { RideSimulatorModalComponent } from '../ride-cockpit/ride-simulator-modal.component';

@Component({
  selector: 'app-telemetry-header',
  standalone: true,
  imports: [CommonModule, FormsModule, RideSimulatorModalComponent],
  providers: [WeatherForecastViewModel],
  templateUrl: './telemetry-header.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'sticky top-0 z-30 block'
  }
})
export class TelemetryHeaderComponent implements AfterViewInit, OnDestroy {
  private readonly headerRef = viewChild<ElementRef<HTMLElement>>('headerEl');
  private resizeObserver?: ResizeObserver;
  private headerMeasureRafId: number | null = null;
  private lastMeasuredHeaderHeight = -1;

  readonly shellVm = inject(AppShellViewModel);
  readonly weatherVm = inject(WeatherForecastViewModel);

  readonly isSimulatorOpen = signal<boolean>(false);
  readonly simMode = this.shellVm.gpsSimulator.mode;
  readonly simSpeedInput = this.shellVm.gpsSimulator.speedKph;
  readonly simPowerInput = this.shellVm.gpsSimulator.powerWatts;
  readonly simTimeScale = this.shellVm.gpsSimulator.timeScale;
  readonly simPreviewSpeedKph = this.shellVm.gpsSimulator.previewSpeedKph;
  readonly simElapsedSeconds = this.shellVm.gpsSimulator.elapsedSimSeconds;
  readonly headerHeightPx = signal<number>(120);

  readonly currentMile = input.required<number>();
  readonly isHeaderCollapsed = input<boolean>(false);
  readonly gpsState = input.required<GpsState>();
  readonly nextTown = input<Place | undefined>();
  readonly nextBikeShop = input<Place | undefined>();

  readonly availableRoutesInput = input<RouteSummary[] | null>(null, { alias: 'availableRoutes' });
  readonly activeRouteIdInput = input<string | null | undefined>(undefined, { alias: 'activeRouteId' });
  readonly routeChange = output<string>();

  readonly unit = this.shellVm.unit;
  readonly riderPowerWatts = this.shellVm.riderPowerWatts;
  readonly effectivePowerWatts = this.shellVm.effectivePowerWatts;
  readonly smartPowerEstimate = this.shellVm.smartPowerEstimate;
  readonly smartPowerWindowMinutes = this.shellVm.smartPowerWindowMinutes;
  readonly paceMode = this.shellVm.paceMode;
  readonly displaySpeed = this.shellVm.displaySpeed;
  readonly speedUnit = this.shellVm.speedUnit;
  readonly twoHourOutlook = this.weatherVm.twoHourOutlook;

  readonly pacePillTooltip = computed(() => {
    const mode = this.paceMode();
    if (mode === 'power') {
      return `Mode: Fixed Power (${this.riderPowerWatts()}W). Click to switch to Smart Auto Power.`;
    }
    if (mode === 'speed') {
      return `Mode: Constant Speed (${this.displaySpeed().toFixed(1)} ${this.speedUnit()}). Click to switch to Fixed Power.`;
    }
    const est = this.smartPowerEstimate();
    if (est.usingFallback) {
      return `Mode: Smart Auto (${est.windowMinutes}m) — waiting for ≥5 moving min of GPS data; currently using ${this.riderPowerWatts()}W baseline fallback. Click to switch to Constant Speed.`;
    }
    const trend =
      est.trendDeltaWatts !== null
        ? ` • ${est.trendDeltaWatts >= 0 ? '+' : ''}${est.trendDeltaWatts}W vs 24h`
        : '';
    return `Mode: Smart Auto (${est.windowMinutes}m) — ~${est.watts}W estimated from ${est.movingMinutesUsed.toFixed(0)} moving min (${est.confidence} confidence${trend}). Click to switch to Constant Speed.`;
  });

  readonly availableRoutes = computed<RouteSummary[]>(() => {
    const inputRoutes = this.availableRoutesInput();
    if (inputRoutes && inputRoutes.length > 0) return inputRoutes;
    return this.shellVm.manifestService.availableRoutes();
  });

  readonly activeRouteId = computed<string | null>(() => {
    const inputId = this.activeRouteIdInput();
    if (inputId !== undefined) return inputId;
    return this.shellVm.activeRouteId();
  });

  readonly activeRouteSummary = computed<RouteSummary | null>(() => {
    const id = this.activeRouteId();
    if (!id) return null;
    return this.availableRoutes().find((r) => r.id === id) || this.shellVm.activeRouteSummary();
  });

  readonly displaySimSpeed = computed(() => {
    const spd = this.shellVm.gpsSimulator.running()
      ? this.shellVm.gpsSimulator.simulatedSpeedKph()
      : this.shellVm.gpsSimulator.speedKph();
    if (this.unit() === 'km') {
      return `${spd.toFixed(1).replace(/\.0$/, '')} km/h`;
    }
    return `${(spd * MILES_PER_KM).toFixed(1)} mph`;
  });

  readonly currentDistanceInUnit = computed(() => {
    return this.unit() === 'miles'
      ? this.currentMile()
      : Math.round(this.currentMile() * KM_PER_MILE * 10) / 10;
  });

  readonly currentKmFormatted = computed(() => (this.currentMile() * KM_PER_MILE).toFixed(1));

  readonly maxDistanceInUnit = computed(() => {
    return this.unit() === 'miles'
      ? this.shellVm.routeService.totalDistanceMiles
      : this.shellVm.routeService.totalDistanceKm;
  });

  readonly sliderStep = computed(() => (this.unit() === 'miles' ? 0.5 : 1.0));

  readonly steppers = [
    { delta: -25, label: '-25' },
    { delta: -5, label: '-5' },
    { delta: 5, label: '+5' },
    { delta: 25, label: '+25' }
  ];

  readonly toggleHeaderCollapse = output<void>();
  readonly toggleGps = output<void>();
  readonly dismissGpsAlert = output<void>();
  readonly clearGpsError = output<void>();
  readonly stepLocation = output<number>();
  readonly sliderChange = output<number>();
  readonly openWeatherModal = output<void>();
  readonly openRouteModal = output<void>();

  formatKmFromMiles(miles: number): string {
    return (miles * KM_PER_MILE).toFixed(1);
  }

  adjustPower(delta: number): void {
    this.shellVm.adjustPower(delta);
  }

  adjustSpeed(delta: number): void {
    this.shellVm.adjustSpeed(delta);
  }

  togglePaceMode(): void {
    this.shellVm.togglePaceMode();
  }

  toggleSmartPowerWindow(): void {
    this.shellVm.toggleSmartPowerWindow();
  }

  toggleUnit(): void {
    const next = this.unit() === 'miles' ? 'km' : 'miles';
    this.shellVm.settings.distanceUnit.set(next);
  }

  onStepLocation(delta: number): void {
    this.stepLocation.emit(delta);
  }

  onSliderChange(value: number): void {
    this.sliderChange.emit(value);
  }

  onRouteChange(newRouteId: string): void {
    this.routeChange.emit(newRouteId);
  }

  toggleSimulatorModal(): void {
    this.isSimulatorOpen.update((v) => !v);
  }

  onSimModeChange(mode: SimulatorMode): void {
    this.shellVm.gpsSimulator.setMode(mode);
  }

  onSimSpeedChange(speed: number): void {
    const valid = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    this.shellVm.gpsSimulator.setSpeed(valid);
  }

  onSimPowerChange(watts: number): void {
    this.shellVm.gpsSimulator.setPower(watts);
  }

  onSimTimeScaleChange(scale: number): void {
    this.shellVm.gpsSimulator.setTimeScale(scale);
  }

  toggleSimulation(): void {
    const sim = this.shellVm.gpsSimulator;
    if (sim.running()) {
      const stopMile = sim.simulatedMile();
      sim.stop();
      this.shellVm.setMile(stopMile, 'simulator', sim.simulatedClockMs() || undefined);
    } else {
      const rawPts = this.shellVm.routeService.trackPoints();
      const guidance = this.shellVm.routeService.guidanceTrackPoints();
      const pts = guidance && guidance.length >= 2 ? guidance : rawPts;
      if (pts && pts.length >= 2) {
        sim.setTrackPoints(pts);
      }
      sim.seek(this.currentMile());
      sim.start(undefined, pts);
    }
  }

  resetSimulation(): void {
    const sim = this.shellVm.gpsSimulator;
    sim.reset();
    const resetMile = sim.simulatedMile();
    const valueInUnit = this.unit() === 'miles' ? resetMile : resetMile * KM_PER_MILE;
    this.sliderChange.emit(valueInUnit);
  }

  ngAfterViewInit(): void {
    this.scheduleHeaderHeightUpdate();
    const el = this.headerRef()?.nativeElement;
    if (typeof ResizeObserver !== 'undefined' && el) {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleHeaderHeightUpdate();
      });
      this.resizeObserver.observe(el);
    }
  }

  ngOnDestroy(): void {
    if (this.headerMeasureRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.headerMeasureRafId);
      this.headerMeasureRafId = null;
    }
    this.resizeObserver?.disconnect();
  }

  private scheduleHeaderHeightUpdate(): void {
    if (typeof requestAnimationFrame === 'undefined') {
      this.updateHeaderHeight();
      return;
    }
    if (this.headerMeasureRafId !== null) return;
    this.headerMeasureRafId = requestAnimationFrame(() => {
      this.headerMeasureRafId = null;
      this.updateHeaderHeight();
    });
  }

  private updateHeaderHeight(): void {
    const el = this.headerRef()?.nativeElement;
    if (!el) return;
    const height = Math.round(el.getBoundingClientRect().height);
    if (height > 0 && height !== this.lastMeasuredHeaderHeight) {
      this.lastMeasuredHeaderHeight = height;
      this.headerHeightPx.set(height);
      if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty('--telemetry-header-height', `${height}px`);
      }
    }
  }
}
