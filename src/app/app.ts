import { ChangeDetectionStrategy, Component, HostListener, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationTab } from './data/models/settings.model';
import { AppShellViewModel } from './features/app-shell/app-shell.viewmodel';
import { ElevationProfileComponent } from './presentation/elevation-profile/elevation-profile.component';
import { RouteMapComponent } from './presentation/route-map/route-map.component';
import { RideCockpitComponent } from './presentation/ride-cockpit/ride-cockpit.component';
import { TelemetryHeaderComponent } from './presentation/telemetry-header/telemetry-header.component';
import { CategoryFilterComponent } from './presentation/category-filter/category-filter.component';
import { WaypointsListComponent } from './presentation/waypoints-list/waypoints-list.component';
import { ResupplyPlannerComponent } from './presentation/resupply-planner/resupply-planner.component';
import { SettingsTabComponent } from './presentation/settings-tab/settings-tab.component';
import { BottomNavComponent } from './presentation/bottom-nav/bottom-nav.component';
import { WelcomeScreenComponent } from './presentation/welcome-screen/welcome-screen.component';
import { WeatherForecastComponent } from './presentation/weather-forecast/weather-forecast.component';
import { RouteSelectorModalComponent } from './presentation/route-selector/route-selector-modal.component';

// Backward compatibility re-export
export { haversineMeters } from './data/math/geo-math';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    ElevationProfileComponent,
    RouteMapComponent,
    RideCockpitComponent,
    TelemetryHeaderComponent,
    CategoryFilterComponent,
    WaypointsListComponent,
    ResupplyPlannerComponent,
    SettingsTabComponent,
    BottomNavComponent,
    WelcomeScreenComponent,
    WeatherForecastComponent,
    RouteSelectorModalComponent
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class App implements OnInit {
  readonly vm = inject(AppShellViewModel);

  // Delegated signal aliases for template & test ergonomics
  readonly routeService = this.vm.routeService;
  readonly settings = this.vm.settings;
  readonly manifestService = this.vm.manifestService;
  readonly toastService = this.vm.toastService;
  readonly geolocation = this.vm.geolocation;
  readonly gpsSimulator = this.vm.gpsSimulator;

  readonly activeRouteId = this.vm.activeRouteId;
  readonly activeRouteSummary = this.vm.activeRouteSummary;
  readonly showWeatherModal = this.vm.showWeatherModal;
  readonly showRouteModal = this.vm.showRouteModal;
  readonly currentMile = this.vm.currentMile;
  readonly avgSpeedMph = this.vm.avgSpeedMph;
  readonly unit = this.vm.unit;
  readonly riderPowerWatts = this.vm.riderPowerWatts;
  readonly effectivePowerWatts = this.vm.effectivePowerWatts;
  readonly smartPowerEstimate = this.vm.smartPowerEstimate;
  readonly smartPowerWindowMinutes = this.vm.smartPowerWindowMinutes;
  readonly paceMode = this.vm.paceMode;
  readonly displaySpeed = this.vm.displaySpeed;
  readonly speedUnit = this.vm.speedUnit;
  readonly activeTab = this.vm.activeTab;
  readonly searchQuery = this.vm.searchQuery;
  readonly gpsState = this.vm.gpsState;
  readonly isHeaderCollapsed = this.vm.isHeaderCollapsed;
  readonly holdingCategory = this.vm.holdingCategory;
  readonly availableCategories = this.vm.availableCategories;
  readonly selectedCategories = this.vm.selectedCategories;
  readonly majorMilestones = this.vm.majorMilestones;
  readonly nearestBailoutTown = this.vm.nearestBailoutTown;
  readonly showMilestonesDrawer = this.vm.showMilestonesDrawer;
  readonly waypointsAhead = this.vm.waypointsAhead;
  readonly nextTown = this.vm.nextTown;
  readonly nextBikeShop = this.vm.nextBikeShop;

  ngOnInit(): void {
    if ((this.settings.activeTab() as string) === 'jump') {
      this.settings.setActiveTab('resupply');
    }
    this.vm.init();
  }

  @HostListener('window:scroll')
  onWindowScroll(): void {
    const currentY = window.scrollY || document.documentElement.scrollTop || 0;
    this.vm.handleScroll(currentY);
  }

  @HostListener('window:keydown.escape')
  onEscapeKey(): void {
    if (this.showWeatherModal()) {
      this.showWeatherModal.set(false);
    } else if (this.showRouteModal()) {
      this.showRouteModal.set(false);
    }
  }

  toggleHeaderCollapse(): void {
    this.vm.toggleHeaderCollapse();
  }

  switchTab(tab: NavigationTab): void {
    this.vm.switchTab(tab);
  }

  adjustPower(delta: number): void {
    this.vm.adjustPower(delta);
  }

  adjustSpeed(delta: number): void {
    this.vm.adjustSpeed(delta);
  }

  togglePaceMode(): void {
    this.vm.togglePaceMode();
  }

  selectRoute(routeId: string | null): Promise<boolean> {
    return this.vm.selectRoute(routeId);
  }

  setMile(mile: number): void {
    this.vm.setMile(mile);
  }

  adjustMile(delta: number): void {
    this.vm.adjustMile(delta);
  }

  stepLocation(deltaInUnit: number): void {
    this.vm.stepLocation(deltaInUnit);
  }

  onSliderChange(valueInUnit: number): void {
    this.vm.onSliderChange(valueInUnit);
  }

  selectMileFromUser(mile: number): void {
    this.vm.selectMileFromUser(mile);
  }

  selectOnlyCategory(category: string): void {
    this.vm.selectOnlyCategory(category);
  }

  handleCategoryPointerDown(category: string, event: PointerEvent): void {
    this.vm.handleCategoryPointerDown(category, event);
  }

  handleCategoryPointerMove(event: PointerEvent): void {
    this.vm.handleCategoryPointerMove(event);
  }

  handleCategoryPointerUp(): void {
    this.vm.handleCategoryPointerUp();
  }

  cancelCategoryPress(): void {
    this.vm.cancelCategoryPress();
  }

  handleCategoryClick(category: string, event: MouseEvent): void {
    this.vm.handleCategoryClick(category, event);
  }

  deselectOrToggleCategory(category: string): void {
    this.vm.deselectOrToggleCategory(category);
  }

  toggleCategory(category: string): void {
    this.vm.toggleCategory(category);
  }

  toggleAllCategories(): void {
    this.vm.toggleAllCategories();
  }

  selectAllCategories(): void {
    this.vm.selectAllCategories();
  }

  getCategoryBadge(category: string): { icon: string; label: string; badgeClass: string } {
    return this.vm.getCategoryBadge(category);
  }

  toggleGps(): void {
    this.vm.toggleGps();
  }

  getGpsFrequencySeconds(): number {
    return this.geolocation.getFrequencySeconds();
  }

  startGpsTracking(): void {
    this.vm.startGpsTracking();
  }

  stopGpsTracking(): void {
    this.vm.stopGpsTracking();
  }

  dismissGpsAlert(): void {
    this.vm.dismissGpsAlert();
  }

  clearGpsError(): void {
    this.vm.clearGpsError();
  }

  simulateGpsLocation(lat: number, lon: number): void {
    this.vm.simulateGpsLocation(lat, lon);
  }
}
