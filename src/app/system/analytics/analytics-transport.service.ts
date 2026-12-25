import { Injectable } from '@angular/core';

/**
 * Pure low-level transport for Google Analytics (`gtag`) and Service Worker sync messaging.
 * Contains zero SettingsService or NetworkStatusService dependencies.
 */
@Injectable({
  providedIn: 'root'
})
export class AnalyticsTransportService {
  isDoNotTrackActive(): boolean {
    if (typeof navigator !== 'undefined' && navigator.doNotTrack === '1') {
      return true;
    }
    if (typeof window !== 'undefined' && (window as unknown as Record<string, unknown>)['doNotTrack'] === '1') {
      return true;
    }
    return false;
  }

  isGtagAvailable(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof (window as unknown as { gtag?: unknown }).gtag === 'function'
    );
  }

  setGaDisabled(measurementId: string, disabled: boolean): void {
    if (typeof window === 'undefined') return;
    (window as unknown as Record<string, unknown>)[`ga-disable-${measurementId}`] = disabled;
  }

  /**
   * Sends an event via `window.gtag`. Returns true if dispatched, false if unavailable or threw.
   */
  sendEvent(eventName: string, params: Record<string, unknown>): boolean {
    if (!this.isGtagAvailable()) {
      return false;
    }
    try {
      const gtag = (window as unknown as { gtag: (...args: unknown[]) => void }).gtag;
      gtag('event', eventName, params);
      return true;
    } catch {
      return false;
    }
  }

  notifyServiceWorkerFlush(messageType = 'FLUSH_OFFLINE_ANALYTICS'): boolean {
    if (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker?.controller
    ) {
      try {
        navigator.serviceWorker.controller.postMessage({ type: messageType });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  getCurrentPathname(): string {
    return typeof window !== 'undefined' ? window.location.pathname : '/';
  }
}
