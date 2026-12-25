import { Injectable, inject, signal, effect, computed } from '@angular/core';
import { SettingsService } from '../settings/settings.service';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { AnalyticsTransportService } from '../../system/analytics/analytics-transport.service';
import { LocalStorageAdapter } from '../../system/storage/local-storage.adapter';

export const GA_MEASUREMENT_ID = 'G-GDV26JZZFJ';
const PENDING_EVENTS_STORAGE_KEY = 'bp_pending_analytics_events';
const MAX_PENDING_AGE_MS = 48 * 60 * 60 * 1000;

const SENSITIVE_KEY_PATTERNS = [
  /^lat$/i,
  /^lng$/i,
  /^lon$/i,
  /^latitude$/i,
  /^longitude$/i,
  /^rider_lat/i,
  /^rider_lng/i,
  /^gps_lat/i,
  /^gps_lng/i,
  /^coordinates$/i,
  /email/i,
  /user/i,
  /password/i
];

export interface BroadLocationContext {
  route_state?: string;
  nearest_town?: string;
  mile_bucket?: string;
  approx_lat?: number;
  approx_lng?: number;
  geo_grid?: string;
}

export interface QueuedEvent {
  name: string;
  params: Record<string, unknown>;
  timestamp: number;
}

@Injectable({
  providedIn: 'root'
})
export class AnalyticsService {
  private readonly settings = inject(SettingsService);
  private readonly networkStatus = inject(NetworkStatusService);
  private readonly transport = inject(AnalyticsTransportService);
  private readonly storage = inject(LocalStorageAdapter);

  readonly broadLocation = signal<BroadLocationContext>({});
  readonly pendingEvents = signal<QueuedEvent[]>([]);
  readonly pendingEventsCount = computed(() => this.pendingEvents().length);

  readonly isDntActive = signal<boolean>(this.transport.isDoNotTrackActive());

  readonly isTelemetryActive = computed(() => {
    return !this.isDntActive() && this.settings.anonymousTelemetryEnabled();
  });

  constructor() {
    this.loadPendingEvents();

    effect(() => {
      const active = this.isTelemetryActive();
      this.transport.setGaDisabled(GA_MEASUREMENT_ID, !active);
      if (!active) {
        this.clearPendingQueue();
        this.transport.notifyServiceWorkerFlush('CLEAR_OFFLINE_ANALYTICS');
      }
    });

    effect(() => {
      const isOnline = this.networkStatus.isOnline();
      if (isOnline && this.isTelemetryActive()) {
        this.flushPendingQueue();
      }
    });
  }

  setBroadLocation(context: BroadLocationContext): void {
    this.broadLocation.set(context);
  }

  trackEvent(eventName: string, params: Record<string, unknown> = {}): void {
    if (!this.isTelemetryActive()) {
      return;
    }

    const mergedParams = {
      ...this.broadLocation(),
      ...params
    };
    const sanitizedParams = this.sanitizeParams(mergedParams);

    const isOnline = this.networkStatus.isOnline();
    if (isOnline && this.transport.sendEvent(eventName, sanitizedParams)) {
      return;
    }

    this.enqueueEvent(eventName, sanitizedParams);
  }

  trackPageView(pageTitle?: string, pagePath?: string): void {
    const cleanPath = pagePath || this.transport.getCurrentPathname();
    this.trackEvent('page_view', {
      page_title: pageTitle || 'Bike Packing Navigator',
      page_location: cleanPath,
      page_path: cleanPath
    });
  }

  trackRouteLoaded(routeId: string, routeName: string, totalMiles: number): void {
    this.trackEvent('route_loaded', {
      route_id: routeId,
      route_name: routeName,
      total_miles: Math.round(totalMiles)
    });
  }

  trackTabChanged(tabName: string): void {
    this.trackEvent('tab_changed', {
      tab_name: tabName
    });
  }

  trackCategoryFiltered(category: string, activeCount: number): void {
    this.trackEvent('category_filtered', {
      category_name: category,
      active_category_count: activeCount
    });
  }

  trackRouteCachedOffline(routeId: string): void {
    this.trackEvent('route_offline_cached', {
      route_id: routeId
    });
  }

  flushPendingQueue(): void {
    const queue = [...this.pendingEvents()];
    if (queue.length === 0 || !this.transport.isGtagAvailable()) {
      this.transport.notifyServiceWorkerFlush();
      return;
    }

    const remaining: QueuedEvent[] = [];
    const now = Date.now();

    for (const item of queue) {
      if (now - item.timestamp > MAX_PENDING_AGE_MS) {
        continue;
      }

      const sent = this.transport.sendEvent(item.name, {
        ...item.params,
        _offline_replayed: 1,
        _queue_time_ms: Math.max(0, now - item.timestamp)
      });

      if (!sent) {
        remaining.push(item);
      }
    }

    this.pendingEvents.set(remaining);
    this.savePendingEvents();
    this.transport.notifyServiceWorkerFlush();
  }

  clearPendingQueue(): void {
    this.pendingEvents.set([]);
    this.storage.removeItem(PENDING_EVENTS_STORAGE_KEY);
  }

  sanitizeParams(params: Record<string, unknown>): Record<string, unknown> {
    const clean: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) {
        continue;
      }

      if (key === 'approx_lat' || key === 'approx_lng') {
        const num = typeof value === 'number' ? value : parseFloat(String(value));
        if (Number.isFinite(num)) {
          clean[key] = Math.round(num * 10) / 10;
        }
        continue;
      }

      if (key === 'geo_grid' || key === 'route_state' || key === 'nearest_town' || key === 'mile_bucket') {
        clean[key] = String(value);
        continue;
      }

      const isSensitive = SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(key));
      if (isSensitive) {
        continue;
      }

      if (typeof value === 'object') {
        continue;
      }

      clean[key] = value;
    }

    return clean;
  }

  private enqueueEvent(name: string, params: Record<string, unknown>): void {
    const event: QueuedEvent = {
      name,
      params,
      timestamp: Date.now()
    };
    this.pendingEvents.update((list) => [...list, event]);
    this.savePendingEvents();
  }

  private loadPendingEvents(): void {
    const list = this.storage.getJson<QueuedEvent[]>(PENDING_EVENTS_STORAGE_KEY);
    if (Array.isArray(list)) {
      const now = Date.now();
      const valid = list.filter((item) => now - item.timestamp < MAX_PENDING_AGE_MS);
      this.pendingEvents.set(valid);
    }
  }

  private savePendingEvents(): void {
    this.storage.setJson(PENDING_EVENTS_STORAGE_KEY, this.pendingEvents());
  }
}
