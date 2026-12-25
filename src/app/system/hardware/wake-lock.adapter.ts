import { Injectable, signal, OnDestroy } from '@angular/core';

interface WakeLockSentinelLike {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

/**
 * Pure wrapper around the Screen Wake Lock API (`navigator.wakeLock`) and `visibilitychange`.
 * Contains zero SettingsService or PWA-gate coupling; callers control when to request/release
 * and whether to auto-reacquire on tab visibility return.
 */
@Injectable({
  providedIn: 'root'
})
export class WakeLockAdapter implements OnDestroy {
  readonly isSupported = signal<boolean>(
    typeof navigator !== 'undefined' && 'wakeLock' in navigator && !!(navigator as any).wakeLock
  );
  readonly isActive = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);

  private sentinel: WakeLockSentinelLike | null = null;
  private autoReacquire = false;
  private readonly visibilityHandler = (): void => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      this.autoReacquire &&
      !this.sentinel
    ) {
      void this.request();
    }
  };
  private listenerAttached = false;

  /**
   * Controls whether the wake lock should automatically be re-acquired
   * when the document becomes visible again.
   */
  setAutoReacquire(enabled: boolean): void {
    this.autoReacquire = enabled;
    if (enabled) {
      this.attachVisibilityListener();
    } else {
      this.detachVisibilityListener();
    }
  }

  async request(): Promise<boolean> {
    if (!this.isSupported() || typeof navigator === 'undefined' || !navigator.wakeLock) {
      return false;
    }

    if (this.sentinel && !this.sentinel.released) {
      this.isActive.set(true);
      return true;
    }

    try {
      const sentinel = (await (navigator.wakeLock as any).request('screen')) as WakeLockSentinelLike;
      this.sentinel = sentinel;
      this.isActive.set(true);
      this.errorMessage.set(null);

      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null;
          this.isActive.set(false);
        }
      });

      return true;
    } catch (err: unknown) {
      this.isActive.set(false);
      this.sentinel = null;
      this.errorMessage.set(err instanceof Error ? err.message : 'Failed to acquire wake lock');
      return false;
    }
  }

  async release(): Promise<void> {
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (sentinel) {
      try {
        await sentinel.release();
      } catch {
        // Ignore release errors when browser already released sentinel
      }
    }
    this.isActive.set(false);
  }

  private attachVisibilityListener(): void {
    if (this.listenerAttached || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.visibilityHandler);
    this.listenerAttached = true;
  }

  private detachVisibilityListener(): void {
    if (!this.listenerAttached || typeof document === 'undefined') return;
    document.removeEventListener('visibilitychange', this.visibilityHandler);
    this.listenerAttached = false;
  }

  ngOnDestroy(): void {
    this.autoReacquire = false;
    this.detachVisibilityListener();
    void this.release();
  }
}
