import { Injectable } from '@angular/core';

/**
 * Pure wrapper around `navigator.geolocation`.
 * SSR-safe with zero domain or state dependencies.
 */
@Injectable({
  providedIn: 'root'
})
export class GeolocationAdapterService {
  isSupported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.geolocation;
  }

  getCurrentPosition(options?: PositionOptions): Promise<GeolocationPosition> {
    return new Promise<GeolocationPosition>((resolve, reject) => {
      if (!this.isSupported()) {
        reject(new Error('Geolocation is not supported by your browser.'));
        return;
      }

      navigator.geolocation.getCurrentPosition(resolve, reject, options);
    });
  }
}
