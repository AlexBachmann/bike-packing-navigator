import { Injectable, inject } from '@angular/core';
import type {
  ActiveClimbSession,
  ClimbSavedPerformance,
  CompletedClimbAttempt
} from '../../data/models/climb-challenge.model';
import { LocalStorageAdapter } from './local-storage.adapter';

export const CLIMB_RESULTS_STORAGE_KEY = 'bpn_climb_results_v1';
export const ACTIVE_CLIMB_STORAGE_KEY = 'bpn_active_climb_v1';

const MAX_ATTEMPTS_PER_CLIMB = 20;

interface StoredClimbBucket {
  attempts: CompletedClimbAttempt[];
}

export type StoredClimbResultsMap = Record<string, Record<string, StoredClimbBucket>>;

/** Builds derived best + latest summary from a list of climb attempts. */
export function summarizeClimbAttempts(
  attempts: ReadonlyArray<CompletedClimbAttempt>
): ClimbSavedPerformance | null {
  if (!attempts.length) return null;
  let best = attempts[0];
  let latest = attempts[0];
  for (const a of attempts) {
    if (a.durationSec < best.durationSec) {
      best = a;
    }
    if (a.completedAtMs >= latest.completedAtMs) {
      latest = a;
    }
  }
  return {
    bestAttempt: best,
    latestAttempt: latest,
    attemptCount: attempts.length
  };
}

/**
 * LocalStorage persistence (`bpn_climb_results_v1` + `bpn_active_climb_v1`) for
 * completed climb times, all-time rank placements, and in-progress climb sessions.
 */
@Injectable({
  providedIn: 'root'
})
export class ClimbResultsStorageService {
  private readonly storage = inject(LocalStorageAdapter);

  loadHistory(): StoredClimbResultsMap {
    const raw = this.storage.getJson<StoredClimbResultsMap>(CLIMB_RESULTS_STORAGE_KEY);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {};
    }
    const clean: StoredClimbResultsMap = {};
    for (const [routeId, routeMap] of Object.entries(raw)) {
      if (!routeMap || typeof routeMap !== 'object' || Array.isArray(routeMap)) continue;
      clean[routeId] = {};
      for (const [climbId, bucket] of Object.entries(routeMap)) {
        if (!bucket || !Array.isArray(bucket.attempts)) continue;
        const valid = bucket.attempts.filter(
          (a) =>
            a &&
            typeof a === 'object' &&
            typeof a.durationSec === 'number' &&
            Number.isFinite(a.durationSec) &&
            a.durationSec > 0
        );
        if (valid.length > 0) {
          clean[routeId][climbId] = { attempts: valid.slice(0, MAX_ATTEMPTS_PER_CLIMB) };
        }
      }
    }
    return clean;
  }

  saveAttempt(routeId: string, attempt: CompletedClimbAttempt): StoredClimbResultsMap {
    if (!routeId || !attempt?.climbId) {
      return this.loadHistory();
    }
    const all = this.loadHistory();
    const routeBucket = all[routeId] ?? {};
    const prevList = routeBucket[attempt.climbId]?.attempts ?? [];
    const nextList = [attempt, ...prevList].slice(0, MAX_ATTEMPTS_PER_CLIMB);
    const updated: StoredClimbResultsMap = {
      ...all,
      [routeId]: {
        ...routeBucket,
        [attempt.climbId]: { attempts: nextList }
      }
    };
    this.storage.setJson(CLIMB_RESULTS_STORAGE_KEY, updated);
    return updated;
  }

  replaceHistory(incoming: unknown): StoredClimbResultsMap {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return this.loadHistory();
    }
    this.storage.setJson(CLIMB_RESULTS_STORAGE_KEY, incoming);
    return this.loadHistory();
  }

  loadActiveSession(): ActiveClimbSession | null {
    const raw = this.storage.getJson<ActiveClimbSession>(ACTIVE_CLIMB_STORAGE_KEY);
    if (
      !raw ||
      typeof raw !== 'object' ||
      !raw.routeId ||
      !raw.climbId ||
      !Number.isFinite(raw.startedAtMs) ||
      !Number.isFinite(raw.endMile)
    ) {
      return null;
    }
    return raw;
  }

  saveActiveSession(session: ActiveClimbSession | null): void {
    if (!session) {
      this.storage.removeItem(ACTIVE_CLIMB_STORAGE_KEY);
      return;
    }
    this.storage.setJson(ACTIVE_CLIMB_STORAGE_KEY, session);
  }

  clearAll(): void {
    this.storage.removeItem(CLIMB_RESULTS_STORAGE_KEY);
    this.storage.removeItem(ACTIVE_CLIMB_STORAGE_KEY);
  }
}
