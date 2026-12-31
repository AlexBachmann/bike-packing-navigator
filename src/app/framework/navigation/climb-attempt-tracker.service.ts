import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  buildClimbLiveChallenge,
  evaluateAllTimeClimbRank,
  formatClimbClockDuration
} from '../../data/math/climb-leaderboard-math';
import type {
  ActiveClimbSession,
  ClimbLiveChallenge,
  ClimbSavedPerformance,
  CompletedClimbAttempt
} from '../../data/models/climb-challenge.model';
import type { Climb } from '../../data/models/elevation.model';
import {
  ClimbResultsStorageService,
  StoredClimbResultsMap,
  summarizeClimbAttempts
} from '../../system/storage/climb-results-storage.service';
import { EmpiricalDataService } from '../empirical/empirical-data.service';
import { ToastService } from '../notifications/toast.service';
import { SettingsService } from '../settings/settings.service';

export type PositionUpdateSource = 'gps' | 'simulator' | 'manual' | 'restore';

export interface ClimbPositionUpdate {
  routeId: string | null;
  mile: number;
  source: PositionUpdateSource;
  climbs: ReadonlyArray<Climb>;
  timestampMs?: number;
}

const MAX_CONTINUOUS_STEP_MILES = 0.5;
const MIN_CLIMB_DURATION_SEC = 30;
const BASE_ENTRY_LOOKBACK_MILES = 0.15;

/**
 * Root-scoped tracker that detects continuous climb entries and summit finishes across
 * all app tabs, stores completed climb times & all-time ranks in localStorage, and
 * rejects manual slider/stepper teleports so casual browsing never corrupts climb records.
 */
@Injectable({
  providedIn: 'root'
})
export class ClimbAttemptTrackerService implements OnDestroy {
  private readonly storage = inject(ClimbResultsStorageService);
  private readonly settings = inject(SettingsService);
  private readonly empirical = inject(EmpiricalDataService);
  private readonly toast = inject(ToastService, { optional: true });

  private readonly rawHistory = signal<StoredClimbResultsMap>(this.storage.loadHistory());
  readonly activeSession = signal<ActiveClimbSession | null>(this.storage.loadActiveSession());
  private readonly nowTickMs = signal<number>(Date.now());

  readonly resultsByRoute = computed<Record<string, Record<string, ClimbSavedPerformance>>>(() => {
    const raw = this.rawHistory();
    const out: Record<string, Record<string, ClimbSavedPerformance>> = {};
    for (const [routeId, routeMap] of Object.entries(raw)) {
      const summaries: Record<string, ClimbSavedPerformance> = {};
      for (const [climbId, bucket] of Object.entries(routeMap)) {
        const sum = summarizeClimbAttempts(bucket.attempts);
        if (sum) {
          summaries[climbId] = sum;
        }
      }
      out[routeId] = summaries;
    }
    return out;
  });

  readonly activeElapsedSeconds = computed<number | null>(() => {
    const session = this.activeSession();
    if (!session) return null;
    return Math.max(0, Math.round((this.nowTickMs() - session.startedAtMs) / 1000));
  });

  private prevObserved: { routeId: string; mile: number; ts: number } | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private readonly unregReset?: () => void;
  private readonly unregBackup?: () => void;

  constructor() {
    if (typeof this.settings?.registerResetHandler === 'function') {
      this.unregReset = this.settings.registerResetHandler(() => {
        this.clearAllLocalOnly();
      });
    }
    if (typeof this.settings?.registerBackupProvider === 'function') {
      this.unregBackup = this.settings.registerBackupProvider(
        'climbResults',
        () => this.storage.loadHistory(),
        (incoming) => {
          this.rawHistory.set(this.storage.replaceHistory(incoming));
        }
      );
    }

    if (this.activeSession()) {
      this.ensureTimer();
    }
  }

  ngOnDestroy(): void {
    this.stopTimer();
    this.unregReset?.();
    this.unregBackup?.();
  }

  getSavedPerformance(routeId: string | null, climbId: string): ClimbSavedPerformance | null {
    if (!routeId || !climbId) return null;
    return this.resultsByRoute()[routeId]?.[climbId] ?? null;
  }

  /** Computes shared #1 record, dynamic chased rank, and live projected total climb duration. */
  buildChallengeForClimb(params: {
    climb: Climb;
    currentMile: number;
    baseRemainingSeconds: number;
    baseElapsedSpanSeconds: number;
    baseRemainingHikeBikeSeconds?: number;
    baseElapsedHikeBikeSeconds?: number;
    liveSpeedKph: number | null;
    predictedSpeedAtLocationKmh: number | null;
  }): ClimbLiveChallenge | null {
    const empStats = this.empirical.climbStatsById().get(params.climb.id);
    if (!empStats) return null;

    const isClimbing =
      params.currentMile >= params.climb.startMile && params.currentMile <= params.climb.endMile;
    const active = this.activeSession();
    const trackedElapsedSeconds =
      isClimbing && active?.climbId === params.climb.id ? this.activeElapsedSeconds() : null;

    return buildClimbLiveChallenge({
      isClimbing,
      baseRemainingSeconds: params.baseRemainingSeconds,
      baseElapsedSpanSeconds: params.baseElapsedSpanSeconds,
      baseRemainingHikeBikeSeconds: params.baseRemainingHikeBikeSeconds,
      baseElapsedHikeBikeSeconds: params.baseElapsedHikeBikeSeconds,
      trackedElapsedSeconds,
      liveSpeedKph: params.liveSpeedKph,
      predictedSpeedAtLocationKmh: params.predictedSpeedAtLocationKmh,
      empiricalStats: empStats
    });
  }

  onPositionUpdate(params: ClimbPositionUpdate): void {
    const { routeId, mile, source, climbs } = params;
    const ts =
      typeof params.timestampMs === 'number' && Number.isFinite(params.timestampMs)
        ? params.timestampMs
        : Date.now();

    if (!routeId || !Number.isFinite(mile)) {
      return;
    }

    const prev = this.prevObserved;
    const prevSameRoute = prev && prev.routeId === routeId ? prev : null;

    if (source === 'restore') {
      // Initial boot location sync: preserve an in-progress activeSession if route matches
      this.prevObserved = { routeId, mile, ts };
      const existing = this.activeSession();
      if (existing && existing.routeId !== routeId) {
        this.setActiveSession(null);
      }
      return;
    }

    if (source === 'manual') {
      this.prevObserved = { routeId, mile, ts };
      // Any manual slider/stepper/jump breaks continuous climb timing cleanly
      if (this.activeSession()) {
        this.setActiveSession(null);
      }
      return;
    }

    this.prevObserved = { routeId, mile, ts };
    this.nowTickMs.set(ts);

    const active = this.activeSession();
    if (active && active.routeId !== routeId) {
      this.setActiveSession(null);
    }

    if (!climbs.length) {
      return;
    }

    const currentActive = this.activeSession();
    if (currentActive) {
      const climb = climbs.find((c) => c.id === currentActive.climbId);
      const stepDelta = mile - currentActive.lastMile;
      if (
        !climb ||
        mile < climb.startMile - 0.25 ||
        Math.abs(stepDelta) > MAX_CONTINUOUS_STEP_MILES
      ) {
        this.setActiveSession(null);
      } else {
        const span = Math.max(0.05, climb.endMile - climb.startMile);
        const priorProgressEnough =
          currentActive.lastMile >= climb.startMile + Math.max(0.05, span * 0.5);

        if (
          mile >= climb.endMile &&
          currentActive.enteredViaBase &&
          priorProgressEnough
        ) {
          const denom = Math.max(1e-6, mile - currentActive.lastMile);
          const frac = Math.max(0, Math.min(1, (climb.endMile - currentActive.lastMile) / denom));
          const summitTs = currentActive.lastUpdateMs + frac * Math.max(0, ts - currentActive.lastUpdateMs);
          this.finalizeClimbAttempt(routeId, climb, currentActive, summitTs);
          return;
        }

        const updated: ActiveClimbSession = {
          ...currentActive,
          lastMile: mile,
          lastUpdateMs: ts,
          maxMileReached: Math.max(currentActive.maxMileReached, mile),
          activeSimulated: currentActive.activeSimulated || source === 'simulator'
        };
        this.setActiveSession(updated);
        return;
      }
    }

    // No active climb session: check if rider continuously entered a climb via its base
    if (!climbs.length) return;
    const climbHere = climbs.find((c) => mile >= c.startMile && mile < c.endMile);
    if (!climbHere) return;

    const span = Math.max(0.05, climbHere.endMile - climbHere.startMile);
    const delta = prevSameRoute ? mile - prevSameRoute.mile : 0;
    const crossedBaseSmoothly =
      prevSameRoute !== null &&
      prevSameRoute.mile <= climbHere.startMile + BASE_ENTRY_LOOKBACK_MILES &&
      delta > 0 &&
      delta <= MAX_CONTINUOUS_STEP_MILES;

    const startedNearBase =
      prevSameRoute === null &&
      mile <= climbHere.startMile + Math.min(0.2, Math.max(0.05, span * 0.12));

    if (!crossedBaseSmoothly && !startedNearBase) {
      return;
    }

    let entryTs = ts;
    if (prevSameRoute && prevSameRoute.mile < climbHere.startMile && delta > 1e-6) {
      const frac = Math.max(
        0,
        Math.min(1, (climbHere.startMile - prevSameRoute.mile) / delta)
      );
      entryTs = prevSameRoute.ts + frac * Math.max(0, ts - prevSameRoute.ts);
    }

    const session: ActiveClimbSession = {
      routeId,
      climbId: climbHere.id,
      climbName: climbHere.name,
      startMile: climbHere.startMile,
      endMile: climbHere.endMile,
      lengthKm: climbHere.lengthKm,
      elevationGainMeters: climbHere.elevationGainMeters,
      enteredViaBase: true,
      startedAtMs: Math.round(entryTs),
      lastMile: mile,
      lastUpdateMs: ts,
      maxMileReached: mile,
      activeSimulated: source === 'simulator'
    };
    this.setActiveSession(session);
  }

  /** Computes completed duration + all-time rank and saves to localStorage. */
  private finalizeClimbAttempt(
    routeId: string,
    climb: Climb,
    session: ActiveClimbSession,
    summitTsMs: number
  ): void {
    this.setActiveSession(null);

    const durationSec = Math.round((summitTsMs - session.startedAtMs) / 1000);
    if (durationSec < MIN_CLIMB_DURATION_SEC) {
      return;
    }

    const lengthKm = Math.max(0.1, climb.lengthKm);
    const hours = durationSec / 3600;
    const avgSpeedKmh = Math.round((lengthKm / hours) * 10) / 10;
    const vamMetersPerHour = Math.round(Math.max(0, climb.elevationGainMeters) / hours);

    if (avgSpeedKmh > 65 || (!session.activeSimulated && vamMetersPerHour > 2600)) {
      return;
    }

    const empStats = this.empirical.climbStatsById().get(climb.id);
    const ranked = evaluateAllTimeClimbRank(empStats, durationSec);

    const rank = ranked ? ranked.projectedRank : null;
    const totalRanked = ranked ? ranked.totalRanked : null;
    const percentileFaster =
      rank !== null && totalRanked !== null && totalRanked > 1
        ? Math.max(0, Math.min(100, Math.round(((totalRanked - rank) / (totalRanked - 1)) * 100)))
        : null;
    const recordGapSec = ranked ? durationSec - ranked.fastestRecord.durationSec : null;

    const paceMode = this.settings.paceMode();
    const effectiveWatts =
      typeof this.settings.effectivePowerWatts === 'function'
        ? this.settings.effectivePowerWatts()
        : this.settings.riderPowerWatts();

    const attempt: CompletedClimbAttempt = {
      climbId: climb.id,
      climbName: climb.name,
      routeId,
      durationSec,
      durationFormatted: formatClimbClockDuration(durationSec),
      rank,
      totalRanked,
      percentileFaster,
      avgSpeedKmh,
      vamMetersPerHour,
      completedAtMs: Math.round(summitTsMs),
      paceMode,
      estimatedWatts: paceMode === 'speed' ? null : effectiveWatts,
      recordGapSec,
      simulated: session.activeSimulated
    };

    const nextHistory = this.storage.saveAttempt(routeId, attempt);
    this.rawHistory.set(nextHistory);

    const rankNote = rank !== null && totalRanked !== null ? ` (#${rank} of ${totalRanked})` : '';
    this.toast?.showSuccess(`Summit! ${climb.name} in ${attempt.durationFormatted}${rankNote}`);
  }

  clearAll(): void {
    this.storage.clearAll();
    this.clearAllLocalOnly();
  }

  private clearAllLocalOnly(): void {
    this.rawHistory.set({});
    this.activeSession.set(null);
    this.prevObserved = null;
    this.stopTimer();
  }

  private setActiveSession(session: ActiveClimbSession | null): void {
    this.activeSession.set(session);
    this.storage.saveActiveSession(session);
    if (session) {
      this.ensureTimer();
    } else {
      this.stopTimer();
    }
  }

  private ensureTimer(): void {
    if (this.tickTimer !== null || typeof window === 'undefined') {
      return;
    }
    this.tickTimer = window.setInterval(() => {
      const active = this.activeSession();
      if (active) {
        if (active.activeSimulated) {
          // Simulated time ticks from GpsSimulatorService drive simulated clocks; avoid regressing them.
          this.nowTickMs.update((prev) => Math.max(prev, Date.now()));
        } else {
          this.nowTickMs.set(Date.now());
        }
      } else {
        this.stopTimer();
      }
    }, 1000);
  }

  private stopTimer(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }
}
