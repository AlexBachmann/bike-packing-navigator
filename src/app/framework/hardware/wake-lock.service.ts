import { Injectable, inject, effect, OnDestroy } from '@angular/core';
import { SettingsService } from '../settings/settings.service';
import { PwaInstallService } from '../../system/hardware/pwa-install.service';
import { WakeLockAdapter } from '../../system/hardware/wake-lock.adapter';

@Injectable({
  providedIn: 'root'
})
export class WakeLockService implements OnDestroy {
  private readonly settings = inject(SettingsService);
  readonly pwaInstall = inject(PwaInstallService);
  private readonly adapter = inject(WakeLockAdapter);

  readonly isSupported = this.adapter.isSupported;
  readonly isActive = this.adapter.isActive;
  readonly errorMessage = this.adapter.errorMessage;

  private inFlightRequest: Promise<boolean> | null = null;
  private visibilityHandler: (() => void) | null = null;
  private userInteractionHandler: (() => void) | null = null;

  constructor() {
    this.init();
  }

  init(): void {
    if (!this.isSupported()) {
      return;
    }

    effect(() => {
      const shouldKeepAwake = this.settings.keepScreenAwake();
      const isStandalone = this.pwaInstall.isStandalone();
      if (shouldKeepAwake && isStandalone) {
        void this.requestWakeLock();
      } else {
        void this.releaseWakeLock();
      }
    });

    if (typeof document !== 'undefined') {
      this.visibilityHandler = () => {
        if (
          document.visibilityState === 'visible' &&
          this.settings.keepScreenAwake() &&
          this.pwaInstall.isStandalone() &&
          !this.isActive()
        ) {
          void this.requestWakeLock();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    if (typeof window !== 'undefined') {
      this.userInteractionHandler = () => {
        if (
          this.settings.keepScreenAwake() &&
          this.pwaInstall.isStandalone() &&
          !this.isActive()
        ) {
          void this.requestWakeLock();
        }
      };
      window.addEventListener('pointerdown', this.userInteractionHandler, { passive: true });
    }
  }

  async requestWakeLock(): Promise<boolean> {
    if (!this.isSupported()) {
      return false;
    }

    if (!this.pwaInstall.isStandalone()) {
      this.errorMessage.set('PWA installation required to activate screen wake lock');
      await this.adapter.release();
      return false;
    }

    if (this.inFlightRequest) {
      return this.inFlightRequest;
    }

    const req = this.adapter.request();
    this.inFlightRequest = req;
    try {
      return await req;
    } finally {
      if (this.inFlightRequest === req) {
        this.inFlightRequest = null;
      }
    }
  }

  async releaseWakeLock(): Promise<void> {
    await this.adapter.release();
  }

  ngOnDestroy(): void {
    void this.releaseWakeLock();
    if (typeof document !== 'undefined' && this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (typeof window !== 'undefined' && this.userInteractionHandler) {
      window.removeEventListener('pointerdown', this.userInteractionHandler);
      this.userInteractionHandler = null;
    }
  }
}
