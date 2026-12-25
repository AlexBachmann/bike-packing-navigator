import { Injectable } from '@angular/core';

/**
 * SSR-safe, exception-safe wrapper around browser localStorage.
 */
@Injectable({
  providedIn: 'root'
})
export class LocalStorageAdapter {
  private getStorage(): Storage | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage;
      }
      if (typeof localStorage !== 'undefined') {
        return localStorage;
      }
    } catch {
      // Blocked storage (e.g. strict privacy mode / sandboxed iframe)
    }
    return null;
  }

  isAvailable(): boolean {
    return this.getStorage() !== null;
  }

  getItem(key: string): string | null {
    const storage = this.getStorage();
    if (!storage) return null;
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  }

  setItem(key: string, value: string): boolean {
    const storage = this.getStorage();
    if (!storage) return false;
    try {
      storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  removeItem(key: string): boolean {
    const storage = this.getStorage();
    if (!storage) return false;
    try {
      storage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }

  clear(): boolean {
    const storage = this.getStorage();
    if (!storage) return false;
    try {
      storage.clear();
      return true;
    } catch {
      return false;
    }
  }

  getKeys(): string[] {
    const storage = this.getStorage();
    if (!storage) return [];
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k !== null) {
          keys.push(k);
        }
      }
      return keys;
    } catch {
      return [];
    }
  }

  getJson<T>(key: string): T | null {
    const raw = this.getItem(key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  setJson(key: string, value: unknown): boolean {
    try {
      return this.setItem(key, JSON.stringify(value));
    } catch {
      return false;
    }
  }
}
