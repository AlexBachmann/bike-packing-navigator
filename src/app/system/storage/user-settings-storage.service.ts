import { Injectable, inject } from '@angular/core';
import {
  UserSettings,
  DEFAULT_USER_SETTINGS,
  MapRendererMode,
  migrateNavigationTab,
  parsePaceMode
} from '../../data/models/settings.model';
import { LocalStorageAdapter } from './local-storage.adapter';

export const MODERN_STORAGE_KEY = 'bpn_user_settings';
export const LEGACY_STORAGE_KEY = 'tour_divide_user_settings';
export const MAP_RENDERER_KEY = 'bpn_map_renderer';

@Injectable({
  providedIn: 'root'
})
export class UserSettingsStorageService {
  private readonly storage = inject(LocalStorageAdapter);

  /**
   * Loads settings from localStorage with fallback:
   * 1. Check modern key (bpn_user_settings)
   * 2. Fallback to legacy key (tour_divide_user_settings)
   * 3. Fallback to DEFAULT_USER_SETTINGS
   * 4. Check dedicated MAP_RENDERER_KEY
   */
  loadSettings(): UserSettings {
    if (!this.storage.isAvailable()) {
      return { ...DEFAULT_USER_SETTINGS };
    }

    try {
      const modernRaw = this.storage.getItem(MODERN_STORAGE_KEY);
      const legacyRaw = this.storage.getItem(LEGACY_STORAGE_KEY);

      let raw: string | null = modernRaw;
      if (!modernRaw) {
        raw = legacyRaw;
      } else if (legacyRaw && legacyRaw !== modernRaw) {
        raw = legacyRaw;
      }

      const result: UserSettings = { ...DEFAULT_USER_SETTINGS };

      if (raw) {
        const parsed = JSON.parse(raw) as Partial<UserSettings>;

        if (parsed.riderWeight !== undefined) {
          result.riderWeight =
            parsed.riderWeight !== null && !isNaN(parsed.riderWeight) && parsed.riderWeight > 0
              ? parsed.riderWeight
              : null;
        }
        if (parsed.bikeWeight !== undefined) {
          result.bikeWeight =
            parsed.bikeWeight !== null && !isNaN(parsed.bikeWeight) && parsed.bikeWeight > 0
              ? parsed.bikeWeight
              : null;
        }
        if (parsed.waterCapacityLiters !== undefined) {
          result.waterCapacityLiters =
            parsed.waterCapacityLiters !== null && !isNaN(parsed.waterCapacityLiters) && parsed.waterCapacityLiters >= 0
              ? parsed.waterCapacityLiters
              : null;
        }
        if (parsed.weightUnit === 'kg' || parsed.weightUnit === 'lbs') {
          result.weightUnit = parsed.weightUnit;
        }
        if (parsed.distanceUnit === 'miles' || parsed.distanceUnit === 'km') {
          result.distanceUnit = parsed.distanceUnit;
        }
        if (typeof parsed.avgSpeedMph === 'number' && !isNaN(parsed.avgSpeedMph)) {
          result.avgSpeedMph = Math.max(1.0, Math.min(50.0, parsed.avgSpeedMph));
        }
        if (typeof parsed.riderPowerWatts === 'number' && !isNaN(parsed.riderPowerWatts)) {
          result.riderPowerWatts = Math.max(0, Math.min(800, Math.round(parsed.riderPowerWatts)));
        }
        const parsedPace = parsePaceMode(parsed.paceMode);
        if (parsedPace) {
          result.paceMode = parsedPace;
        }
        if (parsed.smartPowerWindowMinutes === 30 || parsed.smartPowerWindowMinutes === 60) {
          result.smartPowerWindowMinutes = parsed.smartPowerWindowMinutes;
        }
        if (typeof parsed.climbSurgePercent === 'number' && !isNaN(parsed.climbSurgePercent)) {
          result.climbSurgePercent = Math.max(0, Math.min(100, Math.round(parsed.climbSurgePercent)));
        }
        if (typeof parsed.climbSurgeDurationMinutes === 'number' && !isNaN(parsed.climbSurgeDurationMinutes)) {
          result.climbSurgeDurationMinutes = Math.max(1, Math.min(120, Math.round(parsed.climbSurgeDurationMinutes)));
        }
        if (typeof parsed.hikeBikeThresholdKmh === 'number' && !isNaN(parsed.hikeBikeThresholdKmh)) {
          result.hikeBikeThresholdKmh = Math.max(1.0, Math.min(20.0, parsed.hikeBikeThresholdKmh));
        }
        if (typeof parsed.hikeBikeBaseSpeedKmh === 'number' && !isNaN(parsed.hikeBikeBaseSpeedKmh)) {
          result.hikeBikeBaseSpeedKmh = Math.max(1.0, Math.min(10.0, parsed.hikeBikeBaseSpeedKmh));
        }
        if (parsed.mapStyle === 'dark' || parsed.mapStyle === 'topo') {
          result.mapStyle = parsed.mapStyle;
        }
        if (typeof parsed.mapZoomLevel === 'number' && !isNaN(parsed.mapZoomLevel)) {
          result.mapZoomLevel = Math.max(2, Math.min(18, Math.round(parsed.mapZoomLevel)));
        }
        if (parsed.activeTab) {
          result.activeTab = migrateNavigationTab(parsed.activeTab);
        }
        if (parsed.selectedRouteKey !== undefined) {
          result.selectedRouteKey = parsed.selectedRouteKey;
        }
        if (typeof parsed.currentLocationMile === 'number' && !isNaN(parsed.currentLocationMile)) {
          result.currentLocationMile = Math.max(0, parsed.currentLocationMile);
        }
        if (parsed.routeLocations && typeof parsed.routeLocations === 'object') {
          result.routeLocations = { ...parsed.routeLocations };
        }
        if (typeof parsed.keepScreenAwake === 'boolean') {
          result.keepScreenAwake = parsed.keepScreenAwake;
        }
        if (typeof parsed.anonymousTelemetryEnabled === 'boolean') {
          result.anonymousTelemetryEnabled = parsed.anonymousTelemetryEnabled;
        }
        if (parsed.mapRenderer === 'auto' || parsed.mapRenderer === 'raster') {
          result.mapRenderer = parsed.mapRenderer;
        }
      }

      const storedRenderer = this.storage.getItem(MAP_RENDERER_KEY);
      if (storedRenderer === 'auto' || storedRenderer === 'raster') {
        result.mapRenderer = storedRenderer;
      }

      return result;
    } catch (e) {
      console.warn('Could not read settings from localStorage', e);
      return { ...DEFAULT_USER_SETTINGS };
    }
  }

  /**
   * Persists settings using dual-write to modern, legacy, and dedicated map renderer keys.
   */
  saveSettings(settings: UserSettings): void {
    const json = JSON.stringify(settings);
    this.storage.setItem(LEGACY_STORAGE_KEY, json);
    this.storage.setItem(MODERN_STORAGE_KEY, json);
    if (settings.mapRenderer) {
      this.storage.setItem(MAP_RENDERER_KEY, settings.mapRenderer);
    }
  }

  /**
   * Clears settings keys from storage.
   */
  clearStorage(): void {
    this.storage.removeItem(MAP_RENDERER_KEY);
    this.storage.removeItem(MODERN_STORAGE_KEY);
    this.storage.removeItem(LEGACY_STORAGE_KEY);
  }

  getMapRenderer(): MapRendererMode {
    const val = this.storage.getItem(MAP_RENDERER_KEY);
    return val === 'raster' ? 'raster' : 'auto';
  }

  setMapRenderer(mode: MapRendererMode): void {
    this.storage.setItem(MAP_RENDERER_KEY, mode);
  }
}
