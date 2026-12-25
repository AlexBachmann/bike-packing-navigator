import { Injectable, inject, signal, computed, Signal, WritableSignal } from '@angular/core';
import { CachedRouteWeather } from '../../data/models/weather.model';
import { LocalStorageAdapter } from './local-storage.adapter';

export const WEATHER_THROTTLE_MS = 30 * 60 * 1000;            // 30 minutes
export const WEATHER_STALE_THRESHOLD_MS = 6 * 60 * 60 * 1000;   // 6 hours
export const WEATHER_CACHE_PREFIX = 'bpn_weather_cache_';
export const WEATHER_LEGACY_CACHE_PREFIX = 'td_weather_cache_';

@Injectable({
  providedIn: 'root'
})
export class WeatherCacheService {
  private readonly storage = inject(LocalStorageAdapter);

  readonly lastUpdated: WritableSignal<number | null> = signal<number | null>(null);

  readonly minutesUntilNextAllowedRefresh: Signal<number> = computed<number>(() => {
    const last = this.lastUpdated();
    if (!last) return 0;
    const elapsed = Date.now() - last;
    if (elapsed >= WEATHER_THROTTLE_MS) return 0;
    return Math.ceil((WEATHER_THROTTLE_MS - elapsed) / 60000);
  });

  readonly isStale: Signal<boolean> = computed<boolean>(() => {
    const last = this.lastUpdated();
    if (!last) return true;
    return Date.now() - last > WEATHER_STALE_THRESHOLD_MS;
  });

  getCacheKey(routeId: string): string {
    return `${WEATHER_CACHE_PREFIX}${routeId}`;
  }

  isThrottled(force = false): boolean {
    if (force) return false;
    const last = this.lastUpdated();
    if (!last) return false;
    return Date.now() - last < WEATHER_THROTTLE_MS;
  }

  loadCachedWeather(routeId: string): CachedRouteWeather | null {
    const cached =
      this.storage.getJson<CachedRouteWeather>(this.getCacheKey(routeId)) ??
      this.storage.getJson<CachedRouteWeather>(`${WEATHER_LEGACY_CACHE_PREFIX}${routeId}`);

    if (cached && cached.routeId === routeId) {
      this.lastUpdated.set(cached.lastFetchedTimestamp);
      return cached;
    }
    return null;
  }

  saveCachedWeather(payload: CachedRouteWeather): boolean {
    const saved = this.storage.setJson(this.getCacheKey(payload.routeId), payload);
    if (saved) {
      this.lastUpdated.set(payload.lastFetchedTimestamp);
    }
    return saved;
  }

  clearCache(routeId: string): void {
    this.storage.removeItem(this.getCacheKey(routeId));
    this.storage.removeItem(`${WEATHER_LEGACY_CACHE_PREFIX}${routeId}`);
  }

  clearAll(): void {
    const keys = this.storage.getKeys();
    for (const k of keys) {
      if (k.startsWith(WEATHER_CACHE_PREFIX) || k.startsWith(WEATHER_LEGACY_CACHE_PREFIX)) {
        this.storage.removeItem(k);
      }
    }
    this.lastUpdated.set(null);
  }
}
