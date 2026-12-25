import { Injectable } from '@angular/core';

/**
 * Pure SSR-safe wrapper for clipboard write and vibration haptics APIs.
 */
@Injectable({
  providedIn: 'root'
})
export class ClipboardHapticsService {
  async copyText(text: string): Promise<boolean> {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }

    if (typeof document === 'undefined' || !document.body) {
      return false;
    }

    let textarea: HTMLTextAreaElement | null = null;
    try {
      textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.select();
      return typeof document.execCommand === 'function'
        ? document.execCommand('copy')
        : false;
    } catch {
      return false;
    } finally {
      if (textarea && textarea.parentNode) {
        textarea.parentNode.removeChild(textarea);
      }
    }
  }

  vibrate(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore unsupported/blocked vibration errors
      }
    }
  }
}
