import { Injectable, signal, computed, inject, OnDestroy } from '@angular/core';
import {
  UserSettings,
  DEFAULT_USER_SETTINGS,
  WeightUnit,
  DistanceUnit,
  PaceMode,
  SmartPowerWindowMinutes,
  MapStyle,
  MapRendererMode,
  NavigationTab,
  RiderSex,
  IngredientUnitSystem,
  PersonalCalibrationProfile,
  DEFAULT_PERSONAL_CALIBRATION,
  isPhysicsPaceMode,
  nextPaceMode,
  parsePaceMode
} from '../../data/models/settings.model';
import { SmartPowerEstimate } from '../../data/models/telemetry.model';
import { DietaryTag } from '../../data/models/resupply.model';
import { KM_PER_MILE, LBS_PER_KG, MILES_PER_KM } from '../../data/math/units';
import {
  UserSettingsStorageService,
  MAP_RENDERER_KEY
} from '../../system/storage/user-settings-storage.service';
import { LocalStorageAdapter } from '../../system/storage/local-storage.adapter';

export { MAP_RENDERER_KEY };

const LOCATION_PERSIST_DEBOUNCE_MS = 250;
const ATHLETE_SETTINGS_EXT_KEY = 'bpn_athlete_settings_v1';

const VALID_DIETARY_TAGS = new Set<string>(['vegan', 'gluten_free', 'nut_free', 'dairy_free']);

interface AthleteSettingsExt {
  riderHeightCm?: number | null;
  riderAgeYears?: number | null;
  riderSex?: RiderSex;
  audioMuted?: boolean;
  audioVolume?: number;
  audioTurnChimesEnabled?: boolean;
  audioProximityChimesEnabled?: boolean;
  nightHudMode?: 'auto' | 'on' | 'off';
  batterySaverGps?: boolean;
  persistedCategories?: string[] | null;
  persistedMapPoiFilter?: string;
  packWeightFeedbackEnabled?: boolean;
  plannedConsumableMassKg?: number;
  dietaryFilters?: DietaryTag[];
  ingredientUnitSystem?: IngredientUnitSystem;
  paceCalibrationFactor?: number;
  useEmpiricalCalibration?: boolean;
  personalCalibrationEnabled?: boolean;
  personalCalibration?: PersonalCalibrationProfile;
  fatigueDriftEnabled?: boolean;
}

interface BackupProvider {
  exportFn: () => unknown;
  importFn: (data: unknown) => void;
}

@Injectable({
  providedIn: 'root'
})
export class SettingsService implements OnDestroy {
  private readonly storage = inject(UserSettingsStorageService);
  private readonly localStorageAdapter = inject(LocalStorageAdapter);
  private readonly resetHandlers = new Set<() => void>();
  private readonly backupProviders = new Map<string, BackupProvider>();
  private locationPersistTimer: ReturnType<typeof setTimeout> | null = null;

  readonly riderWeight = signal<number | null>(null);
  readonly bikeWeight = signal<number | null>(null);
  readonly waterCapacityLiters = signal<number | null>(null);
  readonly weightUnit = signal<WeightUnit>('kg');
  readonly distanceUnit = signal<DistanceUnit>('miles');
  readonly avgSpeedMph = signal<number>(10.5);
  readonly riderPowerWatts = signal<number>(100);
  readonly paceMode = signal<PaceMode>('power');
  readonly smartPowerWindowMinutes = signal<SmartPowerWindowMinutes>(
    DEFAULT_USER_SETTINGS.smartPowerWindowMinutes ?? 60
  );
  readonly smartPowerEstimate = signal<SmartPowerEstimate>({
    watts: 100,
    confidence: 'insufficient',
    usingFallback: true,
    windowMinutes: 60,
    movingMinutesUsed: 0,
    movingHours24h: 0,
    sampleCount: 0,
    pointCount24h: 0,
    rawMechanicalWatts: null,
    trendDeltaWatts: null,
    lastPointTimestamp: null
  });
  readonly isPhysicsPaceMode = computed<boolean>(() => isPhysicsPaceMode(this.paceMode()));
  readonly effectivePowerWatts = computed<number>(() => {
    if (this.paceMode() !== 'smart') {
      return this.riderPowerWatts();
    }
    const est = this.smartPowerEstimate();
    return est.usingFallback ? this.riderPowerWatts() : est.watts;
  });
  readonly mapStyle = signal<MapStyle>('dark');
  readonly mapRenderer = signal<MapRendererMode>('auto');
  readonly mapZoomLevel = signal<number>(8);
  readonly activeTab = signal<NavigationTab>('waypoints');
  readonly selectedRouteKey = signal<string | null>(null);
  readonly currentLocationMile = signal<number>(0);
  readonly routeLocations = signal<Record<string, number>>({});
  readonly keepScreenAwake = signal<boolean>(DEFAULT_USER_SETTINGS.keepScreenAwake ?? true);
  readonly anonymousTelemetryEnabled = signal<boolean>(DEFAULT_USER_SETTINGS.anonymousTelemetryEnabled ?? true);

  // Climb Surge & Hike-a-Bike Settings
  readonly climbSurgePercent = signal<number>(10);
  readonly climbSurgeDurationMinutes = signal<number>(10);
  readonly hikeBikeThresholdKmh = signal<number>(6.0);
  readonly hikeBikeBaseSpeedKmh = signal<number>(4.0);

  // Wave 5 Athlete, Audio, HUD, Nutrition & Calibration Settings
  readonly riderHeightCm = signal<number | null>(null);
  readonly riderAgeYears = signal<number | null>(null);
  readonly riderSex = signal<RiderSex>('male');
  readonly audioMuted = signal<boolean>(false);
  readonly audioVolume = signal<number>(0.8);
  readonly audioTurnChimesEnabled = signal<boolean>(true);
  readonly audioProximityChimesEnabled = signal<boolean>(true);
  readonly nightHudMode = signal<'auto' | 'on' | 'off'>('auto');
  readonly batterySaverGps = signal<boolean>(false);
  readonly persistedCategories = signal<string[] | null>(null);
  readonly persistedMapPoiFilter = signal<string>('all');
  readonly packWeightFeedbackEnabled = signal<boolean>(false);
  readonly plannedConsumableMassKg = signal<number>(0);
  readonly dietaryFilters = signal<DietaryTag[]>([]);
  readonly ingredientUnitSystem = signal<IngredientUnitSystem>('imperial');
  readonly paceCalibrationFactor = signal<number>(1.0);
  readonly useEmpiricalCalibration = signal<boolean>(true);
  readonly personalCalibrationEnabled = signal<boolean>(true);
  readonly personalCalibration = signal<PersonalCalibrationProfile>({
    ...DEFAULT_PERSONAL_CALIBRATION
  });
  readonly fatigueDriftEnabled = signal<boolean>(false);

  // Computed display values for hike-a-bike speeds in current distance unit
  readonly displayHikeBikeThreshold = computed(() => {
    const isMiles = this.distanceUnit() === 'miles';
    const kmh = this.hikeBikeThresholdKmh();
    return isMiles ? Math.round(kmh * MILES_PER_KM * 10) / 10 : Math.round(kmh * 10) / 10;
  });

  readonly displayHikeBikeBaseSpeed = computed(() => {
    const isMiles = this.distanceUnit() === 'miles';
    const kmh = this.hikeBikeBaseSpeedKmh();
    return isMiles ? Math.round(kmh * MILES_PER_KM * 10) / 10 : Math.round(kmh * 10) / 10;
  });

  // Computed Climb Surge metrics (follows Smart wattage in smart mode, Fixed wattage in power mode)
  readonly maxClimbSurgePowerWatts = computed(() => {
    return Math.round(this.effectivePowerWatts() * (1 + this.climbSurgePercent() / 100));
  });

  readonly climbSurgeWattsDelta = computed(() => {
    return this.maxClimbSurgePowerWatts() - this.effectivePowerWatts();
  });

  /**
   * Rider body weight ONLY in kg (default 75.0 kg), excluding bike and water.
   * Use for physiological BMR / nutrition calculations.
   */
  readonly riderBodyWeightKg = computed(() => {
    const r = this.riderWeight();
    const isKg = this.weightUnit() === 'kg';
    const riderKg = r !== null ? (isKg ? r : r / LBS_PER_KG) : 75.0;
    return Math.round(riderKg * 10) / 10;
  });

  /**
   * Total loaded system mass in kg (rider + dry bike + water + optional packed consumables).
   * Uses defaults (75 kg rider + 14 kg bike) if custom weights are unset.
   * Use for cycling physics / ETA calculations.
   */
  readonly totalSystemMassKg = computed(() => {
    const r = this.riderWeight();
    const b = this.bikeWeight();
    const w = this.waterCapacityLiters() || 0;
    const foodKg = this.packWeightFeedbackEnabled() ? Math.max(0, this.plannedConsumableMassKg()) : 0;
    const isKg = this.weightUnit() === 'kg';
    const riderKg = r !== null ? (isKg ? r : r / LBS_PER_KG) : 75.0;
    const bikeKg = b !== null ? (isKg ? b : b / LBS_PER_KG) : 14.0;
    return Math.round((riderKg + bikeKg + w + foodKg) * 10) / 10;
  });

  // Computed speed in current display units, rounded to 0.5 precision
  readonly displaySpeed = computed(() => {
    const isKm = this.distanceUnit() === 'km';
    const val = isKm ? this.avgSpeedMph() * KM_PER_MILE : this.avgSpeedMph();
    return Math.round(val * 2) / 2;
  });

  readonly speedUnit = computed(() => {
    return this.distanceUnit() === 'km' ? 'kph' : 'mph';
  });

  // Computed summary metrics
  readonly waterWeightInUnit = computed(() => {
    const liters = this.waterCapacityLiters();
    if (liters === null || liters <= 0) return 0;
    return this.weightUnit() === 'kg'
      ? Math.round(liters * 10) / 10
      : Math.round(liters * LBS_PER_KG * 10) / 10;
  });

  readonly totalBaseWeight = computed(() => {
    const r = this.riderWeight() || 0;
    const b = this.bikeWeight() || 0;
    if (!r && !b) return null;
    return Math.round((r + b) * 10) / 10;
  });

  readonly totalLoadedWeight = computed(() => {
    const r = this.riderWeight() || 0;
    const b = this.bikeWeight() || 0;
    const w = this.waterWeightInUnit();
    if (!r && !b && !w) return null;
    return Math.round((r + b + w) * 10) / 10;
  });

  constructor() {
    this.loadSettings();
  }

  ngOnDestroy(): void {
    this.flushPendingPersist();
  }

  /**
   * Registers a callback invoked during `clearAllLocalStorage()` so domain services
   * can reset their state without introducing upward dependencies in SettingsService.
   * Returns an unsubscribe function.
   */
  registerResetHandler(fn: () => void): () => void {
    this.resetHandlers.add(fn);
    return () => {
      this.resetHandlers.delete(fn);
    };
  }

  /**
   * Registers a domain state provider included in full-app JSON backup/restore.
   * Returns an unsubscribe function.
   */
  registerBackupProvider(
    key: string,
    exportFn: () => unknown,
    importFn: (data: unknown) => void
  ): () => void {
    this.backupProviders.set(key, { exportFn, importFn });
    return () => {
      this.backupProviders.delete(key);
    };
  }

  exportBackupJson(): string {
    const providers: Record<string, unknown> = {};
    for (const [key, provider] of this.backupProviders.entries()) {
      providers[key] = provider.exportFn();
    }

    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: this.buildSettingsSnapshot(),
      athleteExt: this.buildAthleteExtSnapshot(),
      providers
    };
    return JSON.stringify(payload, null, 2);
  }

  importBackupJson(raw: string): { ok: boolean; error?: string } {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'Backup payload must be a JSON object.' };
      }

      if (parsed['version'] !== undefined && parsed['version'] !== 1) {
        return { ok: false, error: `Unsupported backup version: ${String(parsed['version'])}.` };
      }

      if (parsed['settings'] && typeof parsed['settings'] === 'object' && !Array.isArray(parsed['settings'])) {
        this.applyUserSettings(parsed['settings'] as Partial<UserSettings>);
      }

      if (parsed['athleteExt'] && typeof parsed['athleteExt'] === 'object' && !Array.isArray(parsed['athleteExt'])) {
        this.applyAthleteExt(parsed['athleteExt'] as AthleteSettingsExt);
      } else if (parsed['settings'] && typeof parsed['settings'] === 'object' && !Array.isArray(parsed['settings'])) {
        this.applyAthleteExt(parsed['settings'] as AthleteSettingsExt);
      }

      const providers = parsed['providers'];
      if (providers && typeof providers === 'object' && !Array.isArray(providers)) {
        const providerMap = providers as Record<string, unknown>;
        for (const [key, provider] of this.backupProviders.entries()) {
          if (Object.prototype.hasOwnProperty.call(providerMap, key)) {
            provider.importFn(providerMap[key]);
          }
        }
      }

      this.persist();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid backup JSON.'
      };
    }
  }

  loadSettings(): void {
    const loaded = this.storage.loadSettings();
    this.applyUserSettings(loaded);

    const ext = this.localStorageAdapter.getJson<AthleteSettingsExt>(ATHLETE_SETTINGS_EXT_KEY);
    if (ext) {
      this.applyAthleteExt(ext);
    }
  }

  private applyUserSettings(loaded: Partial<UserSettings>): void {
    if (loaded.riderWeight !== undefined) this.riderWeight.set(loaded.riderWeight);
    if (loaded.bikeWeight !== undefined) this.bikeWeight.set(loaded.bikeWeight);
    if (loaded.waterCapacityLiters !== undefined) this.waterCapacityLiters.set(loaded.waterCapacityLiters);
    if (loaded.weightUnit === 'kg' || loaded.weightUnit === 'lbs') this.weightUnit.set(loaded.weightUnit);
    if (loaded.distanceUnit === 'miles' || loaded.distanceUnit === 'km') this.distanceUnit.set(loaded.distanceUnit);
    if (typeof loaded.avgSpeedMph === 'number' && Number.isFinite(loaded.avgSpeedMph)) {
      this.avgSpeedMph.set(Math.max(1.0, Math.min(50.0, loaded.avgSpeedMph)));
    }
    if (typeof loaded.riderPowerWatts === 'number' && Number.isFinite(loaded.riderPowerWatts)) {
      this.riderPowerWatts.set(Math.max(0, Math.min(800, Math.round(loaded.riderPowerWatts))));
    }
    const loadedPace = parsePaceMode(loaded.paceMode);
    if (loadedPace) this.paceMode.set(loadedPace);
    if (loaded.smartPowerWindowMinutes === 30 || loaded.smartPowerWindowMinutes === 60) {
      this.smartPowerWindowMinutes.set(loaded.smartPowerWindowMinutes);
    }
    if (typeof loaded.climbSurgePercent === 'number' && Number.isFinite(loaded.climbSurgePercent)) {
      this.climbSurgePercent.set(Math.max(0, Math.min(100, Math.round(loaded.climbSurgePercent))));
    }
    if (typeof loaded.climbSurgeDurationMinutes === 'number' && Number.isFinite(loaded.climbSurgeDurationMinutes)) {
      this.climbSurgeDurationMinutes.set(Math.max(1, Math.min(120, Math.round(loaded.climbSurgeDurationMinutes))));
    }
    if (typeof loaded.hikeBikeThresholdKmh === 'number' && Number.isFinite(loaded.hikeBikeThresholdKmh)) {
      this.hikeBikeThresholdKmh.set(Math.max(1.0, Math.min(20.0, loaded.hikeBikeThresholdKmh)));
    }
    if (typeof loaded.hikeBikeBaseSpeedKmh === 'number' && Number.isFinite(loaded.hikeBikeBaseSpeedKmh)) {
      this.hikeBikeBaseSpeedKmh.set(Math.max(1.0, Math.min(10.0, loaded.hikeBikeBaseSpeedKmh)));
    }
    if (loaded.mapStyle === 'dark' || loaded.mapStyle === 'topo') this.mapStyle.set(loaded.mapStyle);
    if (typeof loaded.mapZoomLevel === 'number' && Number.isFinite(loaded.mapZoomLevel)) {
      this.mapZoomLevel.set(Math.max(2, Math.min(18, Math.round(loaded.mapZoomLevel))));
    }
    if (loaded.activeTab) this.activeTab.set(loaded.activeTab);
    if (loaded.selectedRouteKey !== undefined) this.selectedRouteKey.set(loaded.selectedRouteKey);
    if (typeof loaded.currentLocationMile === 'number' && Number.isFinite(loaded.currentLocationMile)) {
      this.currentLocationMile.set(Math.max(0, loaded.currentLocationMile));
    }
    if (loaded.routeLocations && typeof loaded.routeLocations === 'object') {
      this.routeLocations.set({ ...loaded.routeLocations });
    }
    if (typeof loaded.keepScreenAwake === 'boolean') this.keepScreenAwake.set(loaded.keepScreenAwake);
    if (typeof loaded.anonymousTelemetryEnabled === 'boolean') {
      this.anonymousTelemetryEnabled.set(loaded.anonymousTelemetryEnabled);
    }
    if (loaded.mapRenderer === 'auto' || loaded.mapRenderer === 'raster') {
      this.mapRenderer.set(loaded.mapRenderer);
    }
  }

  private applyAthleteExt(ext: AthleteSettingsExt): void {
    if (ext.riderHeightCm !== undefined) {
      this.riderHeightCm.set(
        typeof ext.riderHeightCm === 'number' && Number.isFinite(ext.riderHeightCm) && ext.riderHeightCm > 0
          ? ext.riderHeightCm
          : null
      );
    }
    if (ext.riderAgeYears !== undefined) {
      this.riderAgeYears.set(
        typeof ext.riderAgeYears === 'number' && Number.isFinite(ext.riderAgeYears) && ext.riderAgeYears > 0
          ? Math.round(ext.riderAgeYears)
          : null
      );
    }
    if (ext.riderSex === 'male' || ext.riderSex === 'female') {
      this.riderSex.set(ext.riderSex);
    }
    if (typeof ext.audioMuted === 'boolean') this.audioMuted.set(ext.audioMuted);
    if (typeof ext.audioVolume === 'number' && Number.isFinite(ext.audioVolume)) {
      this.audioVolume.set(Math.max(0, Math.min(1, ext.audioVolume)));
    }
    if (typeof ext.audioTurnChimesEnabled === 'boolean') {
      this.audioTurnChimesEnabled.set(ext.audioTurnChimesEnabled);
    }
    if (typeof ext.audioProximityChimesEnabled === 'boolean') {
      this.audioProximityChimesEnabled.set(ext.audioProximityChimesEnabled);
    }
    if (ext.nightHudMode === 'auto' || ext.nightHudMode === 'on' || ext.nightHudMode === 'off') {
      this.nightHudMode.set(ext.nightHudMode);
    }
    if (typeof ext.batterySaverGps === 'boolean') this.batterySaverGps.set(ext.batterySaverGps);
    if (ext.persistedCategories === null) {
      this.persistedCategories.set(null);
    } else if (Array.isArray(ext.persistedCategories)) {
      this.persistedCategories.set(ext.persistedCategories.filter((c): c is string => typeof c === 'string'));
    }
    if (typeof ext.persistedMapPoiFilter === 'string' && ext.persistedMapPoiFilter.length > 0) {
      this.persistedMapPoiFilter.set(ext.persistedMapPoiFilter);
    }
    if (typeof ext.packWeightFeedbackEnabled === 'boolean') {
      this.packWeightFeedbackEnabled.set(ext.packWeightFeedbackEnabled);
    }
    if (typeof ext.plannedConsumableMassKg === 'number' && Number.isFinite(ext.plannedConsumableMassKg)) {
      this.plannedConsumableMassKg.set(Math.max(0, ext.plannedConsumableMassKg));
    }
    if (Array.isArray(ext.dietaryFilters)) {
      this.dietaryFilters.set(ext.dietaryFilters.filter((t): t is DietaryTag => VALID_DIETARY_TAGS.has(t)));
    }
    if (ext.ingredientUnitSystem === 'imperial' || ext.ingredientUnitSystem === 'metric') {
      this.ingredientUnitSystem.set(ext.ingredientUnitSystem);
    }
    if (typeof ext.paceCalibrationFactor === 'number' && Number.isFinite(ext.paceCalibrationFactor)) {
      this.paceCalibrationFactor.set(Math.max(0.6, Math.min(1.5, ext.paceCalibrationFactor)));
    }
    if (typeof ext.useEmpiricalCalibration === 'boolean') {
      this.useEmpiricalCalibration.set(ext.useEmpiricalCalibration);
    }
    if (typeof ext.personalCalibrationEnabled === 'boolean') {
      this.personalCalibrationEnabled.set(ext.personalCalibrationEnabled);
    }
    if (ext.personalCalibration && typeof ext.personalCalibration === 'object') {
      const pc = ext.personalCalibration;
      this.personalCalibration.set({
        cdaM2:
          typeof pc.cdaM2 === 'number' && Number.isFinite(pc.cdaM2)
            ? Math.max(0.32, Math.min(0.68, pc.cdaM2))
            : DEFAULT_PERSONAL_CALIBRATION.cdaM2,
        descentSkillFactor:
          typeof pc.descentSkillFactor === 'number' && Number.isFinite(pc.descentSkillFactor)
            ? Math.max(0.75, Math.min(1.3, pc.descentSkillFactor))
            : DEFAULT_PERSONAL_CALIBRATION.descentSkillFactor,
        hikeSpeedFactor:
          typeof pc.hikeSpeedFactor === 'number' && Number.isFinite(pc.hikeSpeedFactor)
            ? Math.max(0.75, Math.min(1.35, pc.hikeSpeedFactor))
            : DEFAULT_PERSONAL_CALIBRATION.hikeSpeedFactor,
        cdaSamples: typeof pc.cdaSamples === 'number' && Number.isFinite(pc.cdaSamples) ? Math.max(0, Math.round(pc.cdaSamples)) : 0,
        descentSamples:
          typeof pc.descentSamples === 'number' && Number.isFinite(pc.descentSamples)
            ? Math.max(0, Math.round(pc.descentSamples))
            : 0,
        hikeSamples:
          typeof pc.hikeSamples === 'number' && Number.isFinite(pc.hikeSamples)
            ? Math.max(0, Math.round(pc.hikeSamples))
            : 0,
        updatedAtMs: typeof pc.updatedAtMs === 'number' && Number.isFinite(pc.updatedAtMs) ? pc.updatedAtMs : null
      });
    }
    if (typeof ext.fatigueDriftEnabled === 'boolean') {
      this.fatigueDriftEnabled.set(ext.fatigueDriftEnabled);
    }
  }

  private buildSettingsSnapshot(): UserSettings {
    return {
      riderWeight: this.riderWeight(),
      bikeWeight: this.bikeWeight(),
      waterCapacityLiters: this.waterCapacityLiters(),
      weightUnit: this.weightUnit(),
      distanceUnit: this.distanceUnit(),
      avgSpeedMph: this.avgSpeedMph(),
      riderPowerWatts: this.riderPowerWatts(),
      paceMode: this.paceMode(),
      smartPowerWindowMinutes: this.smartPowerWindowMinutes(),
      climbSurgePercent: this.climbSurgePercent(),
      climbSurgeDurationMinutes: this.climbSurgeDurationMinutes(),
      hikeBikeThresholdKmh: this.hikeBikeThresholdKmh(),
      hikeBikeBaseSpeedKmh: this.hikeBikeBaseSpeedKmh(),
      mapStyle: this.mapStyle(),
      mapZoomLevel: this.mapZoomLevel(),
      activeTab: this.activeTab(),
      selectedRouteKey: this.selectedRouteKey(),
      currentLocationMile: this.currentLocationMile(),
      routeLocations: this.routeLocations(),
      keepScreenAwake: this.keepScreenAwake(),
      anonymousTelemetryEnabled: this.anonymousTelemetryEnabled(),
      mapRenderer: this.mapRenderer(),
      riderHeightCm: this.riderHeightCm(),
      riderAgeYears: this.riderAgeYears(),
      riderSex: this.riderSex(),
      audioMuted: this.audioMuted(),
      audioVolume: this.audioVolume(),
      audioTurnChimesEnabled: this.audioTurnChimesEnabled(),
      audioProximityChimesEnabled: this.audioProximityChimesEnabled(),
      nightHudMode: this.nightHudMode(),
      batterySaverGps: this.batterySaverGps(),
      persistedCategories: this.persistedCategories() ?? undefined,
      persistedMapPoiFilter: this.persistedMapPoiFilter(),
      packWeightFeedbackEnabled: this.packWeightFeedbackEnabled(),
      dietaryFilters: this.dietaryFilters(),
      ingredientUnitSystem: this.ingredientUnitSystem(),
      paceCalibrationFactor: this.paceCalibrationFactor(),
      useEmpiricalCalibration: this.useEmpiricalCalibration(),
      personalCalibrationEnabled: this.personalCalibrationEnabled(),
      personalCalibration: { ...this.personalCalibration() },
      fatigueDriftEnabled: this.fatigueDriftEnabled()
    };
  }

  private buildAthleteExtSnapshot(): AthleteSettingsExt {
    return {
      riderHeightCm: this.riderHeightCm(),
      riderAgeYears: this.riderAgeYears(),
      riderSex: this.riderSex(),
      audioMuted: this.audioMuted(),
      audioVolume: this.audioVolume(),
      audioTurnChimesEnabled: this.audioTurnChimesEnabled(),
      audioProximityChimesEnabled: this.audioProximityChimesEnabled(),
      nightHudMode: this.nightHudMode(),
      batterySaverGps: this.batterySaverGps(),
      persistedCategories: this.persistedCategories(),
      persistedMapPoiFilter: this.persistedMapPoiFilter(),
      packWeightFeedbackEnabled: this.packWeightFeedbackEnabled(),
      plannedConsumableMassKg: this.plannedConsumableMassKg(),
      dietaryFilters: this.dietaryFilters(),
      ingredientUnitSystem: this.ingredientUnitSystem(),
      paceCalibrationFactor: this.paceCalibrationFactor(),
      useEmpiricalCalibration: this.useEmpiricalCalibration(),
      personalCalibrationEnabled: this.personalCalibrationEnabled(),
      personalCalibration: { ...this.personalCalibration() },
      fatigueDriftEnabled: this.fatigueDriftEnabled()
    };
  }

  persist(): void {
    this.cancelPendingPersistTimer();
    this.storage.saveSettings(this.buildSettingsSnapshot());
    this.localStorageAdapter.setJson(ATHLETE_SETTINGS_EXT_KEY, this.buildAthleteExtSnapshot());
  }

  flushPendingPersist(): void {
    if (this.locationPersistTimer !== null) {
      this.persist();
    }
  }

  private scheduleLocationPersist(): void {
    this.cancelPendingPersistTimer();
    this.locationPersistTimer = setTimeout(() => {
      this.locationPersistTimer = null;
      this.persist();
    }, LOCATION_PERSIST_DEBOUNCE_MS);
  }

  private cancelPendingPersistTimer(): void {
    if (this.locationPersistTimer !== null) {
      clearTimeout(this.locationPersistTimer);
      this.locationPersistTimer = null;
    }
  }

  setKeepScreenAwake(awake: boolean): void {
    this.keepScreenAwake.set(awake);
    this.persist();
  }

  toggleKeepScreenAwake(): void {
    this.keepScreenAwake.set(!this.keepScreenAwake());
    this.persist();
  }

  setRiderWeight(weight: number | null): void {
    this.riderWeight.set(weight !== null && Number.isFinite(weight) && weight > 0 ? weight : null);
    this.persist();
  }

  setBikeWeight(weight: number | null): void {
    this.bikeWeight.set(weight !== null && Number.isFinite(weight) && weight > 0 ? weight : null);
    this.persist();
  }

  setWaterCapacity(liters: number | null): void {
    this.waterCapacityLiters.set(liters !== null && Number.isFinite(liters) && liters >= 0 ? liters : null);
    this.persist();
  }

  setRiderHeightCm(heightCm: number | null): void {
    this.riderHeightCm.set(heightCm !== null && Number.isFinite(heightCm) && heightCm > 0 ? heightCm : null);
    this.persist();
  }

  setRiderAgeYears(age: number | null): void {
    this.riderAgeYears.set(age !== null && Number.isFinite(age) && age > 0 ? Math.round(age) : null);
    this.persist();
  }

  setRiderSex(sex: RiderSex): void {
    this.riderSex.set(sex);
    this.persist();
  }

  setAudioMuted(muted: boolean): void {
    this.audioMuted.set(muted);
    this.persist();
  }

  setAudioVolume(volume: number): void {
    const clamped = Number.isFinite(volume) ? Math.max(0, Math.min(1, Math.round(volume * 100) / 100)) : 0.8;
    this.audioVolume.set(clamped);
    this.persist();
  }

  setAudioTurnChimesEnabled(enabled: boolean): void {
    this.audioTurnChimesEnabled.set(enabled);
    this.persist();
  }

  setAudioProximityChimesEnabled(enabled: boolean): void {
    this.audioProximityChimesEnabled.set(enabled);
    this.persist();
  }

  setNightHudMode(mode: 'auto' | 'on' | 'off'): void {
    this.nightHudMode.set(mode);
    this.persist();
  }

  setBatterySaverGps(enabled: boolean): void {
    this.batterySaverGps.set(enabled);
    this.persist();
  }

  setPersistedCategories(categories: string[] | null): void {
    this.persistedCategories.set(categories ? [...categories] : null);
    this.persist();
  }

  setPersistedMapPoiFilter(filter: string): void {
    this.persistedMapPoiFilter.set(filter || 'all');
    this.persist();
  }

  setPackWeightFeedbackEnabled(enabled: boolean): void {
    this.packWeightFeedbackEnabled.set(enabled);
    this.persist();
  }

  setPlannedConsumableMassKg(massKg: number): void {
    const clamped = Number.isFinite(massKg) ? Math.max(0, Math.round(massKg * 100) / 100) : 0;
    this.plannedConsumableMassKg.set(clamped);
    this.persist();
  }

  setDietaryFilters(tags: DietaryTag[]): void {
    this.dietaryFilters.set(tags.filter((t) => VALID_DIETARY_TAGS.has(t)));
    this.persist();
  }

  setIngredientUnitSystem(system: IngredientUnitSystem): void {
    this.ingredientUnitSystem.set(system);
    this.persist();
  }

  setPaceCalibrationFactor(factor: number): void {
    const clamped = Number.isFinite(factor)
      ? Math.max(0.6, Math.min(1.5, Math.round(factor * 1000) / 1000))
      : 1.0;
    this.paceCalibrationFactor.set(clamped);
    this.persist();
  }

  setUseEmpiricalCalibration(enabled: boolean): void {
    this.useEmpiricalCalibration.set(!!enabled);
    this.persist();
  }

  setPersonalCalibrationEnabled(enabled: boolean): void {
    this.personalCalibrationEnabled.set(!!enabled);
    this.persist();
  }

  setPersonalCalibration(profile: PersonalCalibrationProfile): void {
    this.personalCalibration.set({
      cdaM2: Math.max(0.32, Math.min(0.68, profile.cdaM2)),
      descentSkillFactor: Math.max(0.75, Math.min(1.3, profile.descentSkillFactor)),
      hikeSpeedFactor: Math.max(0.75, Math.min(1.35, profile.hikeSpeedFactor)),
      cdaSamples: Math.max(0, Math.round(profile.cdaSamples)),
      descentSamples: Math.max(0, Math.round(profile.descentSamples)),
      hikeSamples: Math.max(0, Math.round(profile.hikeSamples)),
      updatedAtMs: profile.updatedAtMs
    });
    this.persist();
  }

  resetPersonalCalibration(): void {
    this.personalCalibration.set({ ...DEFAULT_PERSONAL_CALIBRATION });
    this.persist();
  }

  setFatigueDriftEnabled(enabled: boolean): void {
    this.fatigueDriftEnabled.set(!!enabled);
    this.persist();
  }

  setPaceMode(mode: PaceMode): void {
    this.paceMode.set(mode);
    this.persist();
  }

  togglePaceMode(): void {
    this.paceMode.set(nextPaceMode(this.paceMode()));
    this.persist();
  }

  setSmartPowerWindowMinutes(minutes: SmartPowerWindowMinutes): void {
    const valid: SmartPowerWindowMinutes = minutes === 30 ? 30 : 60;
    this.smartPowerWindowMinutes.set(valid);
    this.persist();
  }

  setSmartPowerEstimate(estimate: SmartPowerEstimate): void {
    this.smartPowerEstimate.set(estimate);
  }

  adjustPower(delta: number): void {
    const current = this.riderPowerWatts();
    const next = Math.max(0, Math.min(800, current + delta));
    this.riderPowerWatts.set(next);
    this.persist();
  }

  setPower(watts: number): void {
    const clamped = Math.max(0, Math.min(800, Math.round(watts)));
    this.riderPowerWatts.set(clamped);
    this.persist();
  }

  adjustSpeed(delta: number): void {
    const isKm = this.distanceUnit() === 'km';
    const currentSpeed = isKm ? this.avgSpeedMph() * KM_PER_MILE : this.avgSpeedMph();
    const roundedCurrent = Math.round(currentSpeed * 2) / 2;
    const step = delta > 0 ? 0.5 : -0.5;
    const nextSpeed = Math.max(isKm ? 2.0 : 1.0, Math.min(isKm ? 80.0 : 50.0, roundedCurrent + step));
    const nextMph = isKm ? nextSpeed / KM_PER_MILE : nextSpeed;
    this.avgSpeedMph.set(Math.round(nextMph * 1000) / 1000);
    this.persist();
  }

  setAvgSpeedMph(speed: number): void {
    const clamped = Math.max(1.0, Math.min(50.0, Math.round(speed * 10) / 10));
    this.avgSpeedMph.set(clamped);
    this.persist();
  }

  toggleWeightUnit(): void {
    const currentUnit = this.weightUnit();
    const nextUnit: WeightUnit = currentUnit === 'kg' ? 'lbs' : 'kg';

    const r = this.riderWeight();
    const b = this.bikeWeight();

    if (currentUnit === 'kg' && nextUnit === 'lbs') {
      if (r !== null) this.riderWeight.set(Math.round(r * LBS_PER_KG * 10) / 10);
      if (b !== null) this.bikeWeight.set(Math.round(b * LBS_PER_KG * 10) / 10);
    } else if (currentUnit === 'lbs' && nextUnit === 'kg') {
      if (r !== null) this.riderWeight.set(Math.round((r / LBS_PER_KG) * 10) / 10);
      if (b !== null) this.bikeWeight.set(Math.round((b / LBS_PER_KG) * 10) / 10);
    }

    this.weightUnit.set(nextUnit);
    this.persist();
  }

  setClimbSurgePercent(percent: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    this.climbSurgePercent.set(clamped);
    this.persist();
  }

  setClimbSurgeDurationMinutes(minutes: number): void {
    const clamped = Math.max(1, Math.min(120, Math.round(minutes)));
    this.climbSurgeDurationMinutes.set(clamped);
    this.persist();
  }

  setHikeBikeThresholdKmh(kmh: number): void {
    const clamped = Math.max(1.0, Math.min(20.0, Math.round(kmh * 10) / 10));
    this.hikeBikeThresholdKmh.set(clamped);
    this.persist();
  }

  setHikeBikeBaseSpeedKmh(kmh: number): void {
    const clamped = Math.max(1.0, Math.min(10.0, Math.round(kmh * 10) / 10));
    this.hikeBikeBaseSpeedKmh.set(clamped);
    this.persist();
  }

  setHikeBikeThresholdInUnit(value: number): void {
    if (value === null || !Number.isFinite(value) || value <= 0) return;
    const isMiles = this.distanceUnit() === 'miles';
    const kmh = isMiles ? value / MILES_PER_KM : value;
    this.setHikeBikeThresholdKmh(kmh);
  }

  setHikeBikeBaseSpeedInUnit(value: number): void {
    if (value === null || !Number.isFinite(value) || value <= 0) return;
    const isMiles = this.distanceUnit() === 'miles';
    const kmh = isMiles ? value / MILES_PER_KM : value;
    this.setHikeBikeBaseSpeedKmh(kmh);
  }

  setMapStyle(style: MapStyle): void {
    this.mapStyle.set(style);
    this.persist();
  }

  toggleMapStyle(): void {
    this.mapStyle.set(this.mapStyle() === 'dark' ? 'topo' : 'dark');
    this.persist();
  }

  setMapRenderer(mode: MapRendererMode): void {
    this.mapRenderer.set(mode);
    this.persist();
  }

  setActiveTab(tab: NavigationTab): void {
    this.activeTab.set(tab);
    this.persist();
  }

  setMapZoomLevel(zoom: number): void {
    if (typeof zoom === 'number' && Number.isFinite(zoom)) {
      const clamped = Math.max(2, Math.min(18, Math.round(zoom)));
      this.mapZoomLevel.set(clamped);
      this.persist();
    }
  }

  /**
   * Clears settings storage, invokes registered reset hooks, and resets all signals
   * to defaults without immediately re-persisting them back to localStorage.
   */
  clearAllLocalStorage(): void {
    this.cancelPendingPersistTimer();
    this.storage.clearStorage();
    this.localStorageAdapter.removeItem(ATHLETE_SETTINGS_EXT_KEY);
    for (const handler of this.resetHandlers) {
      handler();
    }
    this.riderWeight.set(DEFAULT_USER_SETTINGS.riderWeight);
    this.bikeWeight.set(DEFAULT_USER_SETTINGS.bikeWeight);
    this.waterCapacityLiters.set(DEFAULT_USER_SETTINGS.waterCapacityLiters);
    this.weightUnit.set(DEFAULT_USER_SETTINGS.weightUnit);
    this.distanceUnit.set(DEFAULT_USER_SETTINGS.distanceUnit);
    this.avgSpeedMph.set(DEFAULT_USER_SETTINGS.avgSpeedMph);
    this.riderPowerWatts.set(DEFAULT_USER_SETTINGS.riderPowerWatts);
    this.paceMode.set(DEFAULT_USER_SETTINGS.paceMode ?? 'power');
    this.smartPowerWindowMinutes.set(DEFAULT_USER_SETTINGS.smartPowerWindowMinutes ?? 60);
    this.smartPowerEstimate.set({
      watts: DEFAULT_USER_SETTINGS.riderPowerWatts,
      confidence: 'insufficient',
      usingFallback: true,
      windowMinutes: DEFAULT_USER_SETTINGS.smartPowerWindowMinutes ?? 60,
      movingMinutesUsed: 0,
      movingHours24h: 0,
      sampleCount: 0,
      pointCount24h: 0,
      rawMechanicalWatts: null,
      trendDeltaWatts: null,
      lastPointTimestamp: null
    });
    this.climbSurgePercent.set(DEFAULT_USER_SETTINGS.climbSurgePercent ?? 10);
    this.climbSurgeDurationMinutes.set(DEFAULT_USER_SETTINGS.climbSurgeDurationMinutes ?? 10);
    this.hikeBikeThresholdKmh.set(DEFAULT_USER_SETTINGS.hikeBikeThresholdKmh ?? 6.0);
    this.hikeBikeBaseSpeedKmh.set(DEFAULT_USER_SETTINGS.hikeBikeBaseSpeedKmh ?? 4.0);
    this.mapStyle.set(DEFAULT_USER_SETTINGS.mapStyle ?? 'dark');
    this.mapRenderer.set(DEFAULT_USER_SETTINGS.mapRenderer ?? 'auto');
    this.mapZoomLevel.set(DEFAULT_USER_SETTINGS.mapZoomLevel ?? 8);
    this.activeTab.set(DEFAULT_USER_SETTINGS.activeTab ?? 'waypoints');
    this.selectedRouteKey.set(null);
    this.currentLocationMile.set(0);
    this.routeLocations.set({});
    this.keepScreenAwake.set(DEFAULT_USER_SETTINGS.keepScreenAwake ?? true);
    this.anonymousTelemetryEnabled.set(DEFAULT_USER_SETTINGS.anonymousTelemetryEnabled ?? true);
    this.riderHeightCm.set(null);
    this.riderAgeYears.set(null);
    this.riderSex.set('male');
    this.audioMuted.set(false);
    this.audioVolume.set(0.8);
    this.audioTurnChimesEnabled.set(true);
    this.audioProximityChimesEnabled.set(true);
    this.nightHudMode.set('auto');
    this.batterySaverGps.set(false);
    this.persistedCategories.set(null);
    this.persistedMapPoiFilter.set('all');
    this.packWeightFeedbackEnabled.set(false);
    this.plannedConsumableMassKg.set(0);
    this.dietaryFilters.set([]);
    this.ingredientUnitSystem.set('imperial');
    this.paceCalibrationFactor.set(1.0);
    this.useEmpiricalCalibration.set(true);
    this.personalCalibrationEnabled.set(true);
    this.personalCalibration.set({ ...DEFAULT_PERSONAL_CALIBRATION });
    this.fatigueDriftEnabled.set(false);
  }

  setAnonymousTelemetryEnabled(enabled: boolean): void {
    this.anonymousTelemetryEnabled.set(enabled);
    this.persist();
  }

  toggleAnonymousTelemetry(): void {
    this.anonymousTelemetryEnabled.set(!this.anonymousTelemetryEnabled());
    this.persist();
  }

  setSelectedRouteKey(routeKey: string | null): void {
    this.selectedRouteKey.set(routeKey);
    this.persist();
  }

  saveLocation(routeId: string | null, mile: number): void {
    const validMile = Math.max(0, Number.isFinite(mile) ? mile : 0);
    this.currentLocationMile.set(validMile);
    if (routeId) {
      this.routeLocations.update((locs) => ({
        ...locs,
        [routeId]: validMile
      }));
    }
    this.scheduleLocationPersist();
  }

  getLocationForRoute(routeId: string | null): number {
    if (!routeId) {
      return this.currentLocationMile() || 0;
    }
    const locs = this.routeLocations();
    return locs[routeId] !== undefined ? locs[routeId] : 0;
  }
}
