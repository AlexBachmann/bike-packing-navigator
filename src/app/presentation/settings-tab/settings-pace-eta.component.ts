import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PaceMode, DistanceUnit, SmartPowerWindowMinutes, isPhysicsPaceMode } from '../../data/models/settings.model';
import { SmartPowerEstimate } from '../../data/models/telemetry.model';
import { MILES_PER_KM } from '../../data/math/units';

@Component({
  selector: 'app-settings-pace-eta',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
      <div class="flex items-center justify-between mb-3">
        <div>
          <h2 class="font-bold text-white text-sm flex items-center gap-1.5">
            <span aria-hidden="true">⏱️</span>
            <span>Pace & ETA Calculation</span>
          </h2>
          <p class="text-[11px] text-slate-400 mt-0.5">Choose fixed wattage, adaptive Smart Auto power, or constant speed.</p>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-2">
        <button
          type="button"
          (click)="onSetPaceMode('power')"
          data-testid="settings-mode-power"
          class="p-2.5 rounded-lg border text-left cursor-pointer transition"
          [ngClass]="paceMode() === 'power'
            ? 'bg-emerald-500/10 border-emerald-500/50 text-emerald-300 shadow-sm'
            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="font-bold text-xs flex items-center gap-1">⚡ Fixed Power</span>
            @if (paceMode() === 'power') {
              <span class="text-[9px] text-emerald-400 font-mono font-bold bg-emerald-500/20 px-1.5 py-0.5 rounded">FIXED</span>
            }
          </div>
          <p class="text-[10px] text-slate-400 mt-1">Manual target ({{ riderPowerWatts() }}W) with rig weight, terrain &amp; empirical calibration.</p>
          <p class="text-[9px] font-mono text-emerald-300/80 mt-1">{{ fixedPowerCohortHint() }}</p>
        </button>

        <button
          type="button"
          (click)="onSetPaceMode('smart')"
          data-testid="settings-mode-smart"
          class="p-2.5 rounded-lg border border-dashed text-left cursor-pointer transition"
          [ngClass]="paceMode() === 'smart'
            ? 'bg-violet-500/10 border-violet-500/60 text-violet-200 shadow-sm'
            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="font-bold text-xs flex items-center gap-1">✨ Smart Auto</span>
            @if (paceMode() === 'smart') {
              <span
                class="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded"
                [ngClass]="smartPowerEstimate().usingFallback
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-violet-500/25 text-violet-200'"
              >
                {{ smartPowerEstimate().usingFallback ? 'BASE' : 'AUTO' }}
              </span>
            }
          </div>
          <p class="text-[10px] text-slate-400 mt-1">Infers sustainable power (~{{ effectivePowerWatts() }}W) from your last {{ smartPowerWindowMinutes() }}m GPS &amp; 24h history.</p>
        </button>

        <button
          type="button"
          (click)="onSetPaceMode('speed')"
          data-testid="settings-mode-speed"
          class="p-2.5 rounded-lg border text-left cursor-pointer transition"
          [ngClass]="paceMode() === 'speed'
            ? 'bg-cyan-500/10 border-cyan-500/50 text-cyan-300 shadow-sm'
            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="font-bold text-xs flex items-center gap-1">🚴 Const Speed</span>
            @if (paceMode() === 'speed') {
              <span class="text-[9px] text-cyan-400 font-mono font-bold bg-cyan-500/20 px-1.5 py-0.5 rounded">ACTIVE</span>
            }
          </div>
          <p class="text-[10px] text-slate-400 mt-1">Flat average pace ({{ displaySpeed().toFixed(1) }} {{ speedUnit() }}) ignoring hills &amp; wind.</p>
        </button>
      </div>

      <!-- Smart Auto Power Window & Live Telemetry Card -->
      @if (paceMode() === 'smart') {
        <div class="mt-3 p-3 rounded-xl bg-violet-950/20 border border-violet-500/35 space-y-3" data-testid="smart-power-panel">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div class="text-xs font-bold text-violet-200 flex items-center gap-1.5">
                <span aria-hidden="true">✨</span>
                <span>Smart Power Window</span>
              </div>
              <p class="text-[10px] text-slate-400 mt-0.5">
                Inverse physics over 15s fixes, rig mass, surface Crr, historical riders &amp; wind.
              </p>
            </div>
            <div class="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px] font-mono">
              <button
                type="button"
                (click)="onSmartWindowChange(30)"
                class="px-2.5 py-1 rounded-md cursor-pointer transition"
                [ngClass]="smartPowerWindowMinutes() === 30 ? 'bg-violet-600 text-white font-bold' : 'text-slate-400 hover:text-white'"
              >
                30 min
              </button>
              <button
                type="button"
                (click)="onSmartWindowChange(60)"
                class="px-2.5 py-1 rounded-md cursor-pointer transition"
                [ngClass]="smartPowerWindowMinutes() === 60 ? 'bg-violet-600 text-white font-bold' : 'text-slate-400 hover:text-white'"
              >
                60 min
              </button>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-mono bg-slate-950/70 rounded-lg p-2.5 border border-slate-800/80">
            <div>
              <div class="text-[9px] uppercase text-slate-400">Est. Baseline</div>
              <div class="text-sm font-black mt-0.5" [ngClass]="smartPowerEstimate().usingFallback ? 'text-amber-300' : 'text-violet-300'">
                ~{{ effectivePowerWatts() }} W
              </div>
              <div class="text-[9px] text-slate-500">
                {{ smartPowerEstimate().usingFallback ? 'Baseline fallback' : (smartPowerEstimate().confidence + ' conf.') }}
              </div>
            </div>
            <div>
              <div class="text-[9px] uppercase text-slate-400">Window Moving</div>
              <div class="text-sm font-black text-slate-200 mt-0.5">
                {{ smartPowerEstimate().movingMinutesUsed.toFixed(0) }}m
              </div>
              <div class="text-[9px] text-slate-500">{{ smartPowerEstimate().sampleCount }} segments</div>
            </div>
            <div>
              <div class="text-[9px] uppercase text-slate-400">24h Buffer</div>
              <div class="text-sm font-black text-slate-200 mt-0.5">
                {{ telemetryPointCount() }} pts
              </div>
              <div class="text-[9px] text-slate-500">{{ smartPowerEstimate().movingHours24h.toFixed(1) }}h moving</div>
            </div>
            <div>
              <div class="text-[9px] uppercase text-slate-400">Fatigue Trend</div>
              @if (smartPowerEstimate().trendDeltaWatts !== null) {
                @let delta = smartPowerEstimate().trendDeltaWatts!;
                <div
                  class="text-sm font-black mt-0.5"
                  [ngClass]="delta <= -5 ? 'text-amber-300' : (delta >= 5 ? 'text-emerald-400' : 'text-slate-300')"
                >
                  {{ delta >= 0 ? '+' : '' }}{{ delta }} W
                </div>
                <div class="text-[9px] text-slate-500">vs earlier 24h</div>
              } @else {
                <div class="text-sm font-black text-slate-500 mt-0.5">—</div>
                <div class="text-[9px] text-slate-500">Needs 45m+ history</div>
              }
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
            <div class="flex flex-wrap items-center gap-2">
              <label for="smart-fallback-power-input" class="text-slate-400">Fallback baseline (W):</label>
              <input
                id="smart-fallback-power-input"
                type="number"
                [min]="40"
                [max]="500"
                step="5"
                [ngModel]="riderPowerWatts()"
                (ngModelChange)="onFallbackPowerChange($event)"
                class="w-20 bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-xs font-mono text-white focus:outline-none focus:border-violet-500"
              />
              <span class="text-[9px] font-mono text-violet-300/80">{{ powerCohortHint() }}</span>
            </div>
            <button
              type="button"
              (click)="clear24hTelemetry.emit()"
              [disabled]="telemetryPointCount() === 0"
              class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 disabled:opacity-40 text-[10px] font-mono text-slate-300 cursor-pointer transition"
            >
              Clear 24h Buffer
            </button>
          </div>
        </div>
      }

      <!-- Power Model Advanced Parameters (shared by Fixed Power & Smart Auto) -->
      @if (isPhysicsMode()) {
        <div class="mt-4 pt-3 border-t border-slate-800 space-y-3.5">
          <div>
            <div class="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <span aria-hidden="true">⚡</span>
              <span>Climb Surge & Hike-a-Bike Parameters</span>
            </div>
            <p class="text-[11px] text-slate-400 leading-relaxed mt-1">
              We use the following parameters in the Power Model (only) to estimate your speed in different segments depending on various variables. It's completely okay to give rough estimates based on your fitness level.
            </p>
          </div>

          <!-- 1. Climb Surge (%) -->
          <div>
            <div class="flex items-center justify-between text-xs mb-1">
              <label for="climb-surge-percent-input" class="text-slate-300 font-medium">Climb Surge</label>
              <span class="text-[10px] text-emerald-400 font-mono">max +{{ climbSurgeWattsDelta() }}W</span>
            </div>
            <div class="relative">
              <input
                id="climb-surge-percent-input"
                type="number"
                [min]="0"
                [max]="100"
                step="5"
                [ngModel]="climbSurgePercent()"
                (ngModelChange)="onClimbSurgePercentChange($event)"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
              />
              <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">% extra power</span>
            </div>
            <p class="text-[10px] text-slate-500 mt-1">
              Extra power you can output on steep climbs to stay on the bike. At {{ effectivePowerWatts() }}W baseline: max {{ maxClimbSurgePowerWatts() }}W.
            </p>
          </div>

          <!-- 2. Climb Surge Duration (min) -->
          <div>
            <div class="flex items-center justify-between text-xs mb-1">
              <label for="climb-surge-duration-input" class="text-slate-300 font-medium">Climb Surge Duration</label>
              <span class="text-[10px] text-emerald-400 font-mono">in minutes</span>
            </div>
            <div class="relative">
              <input
                id="climb-surge-duration-input"
                type="number"
                [min]="1"
                [max]="60"
                step="1"
                [ngModel]="climbSurgeDurationMinutes()"
                (ngModelChange)="onClimbSurgeDurationMinutesChange($event)"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
              />
              <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">Minutes</span>
            </div>
            <p class="text-[10px] text-slate-500 mt-1">
              Maximum time holding excessive power. Reaching this limit triggers a 15-min hike-a-bike cool-off (cancelled early if summit is reached).
            </p>
          </div>

          <!-- 3. Hike-a-Bike Speed Threshold -->
          <div>
            <div class="flex items-center justify-between text-xs mb-1">
              <label for="hab-threshold-input" class="text-slate-300 font-medium">Hike-a-Bike Speed Threshold</label>
              <span class="text-[10px] text-amber-400 font-mono">switch to push</span>
            </div>
            <div class="relative">
              <input
                id="hab-threshold-input"
                type="number"
                [min]="distanceUnit() === 'miles' ? 1 : 2"
                [max]="distanceUnit() === 'miles' ? 10 : 15"
                [step]="distanceUnit() === 'miles' ? 0.1 : 0.5"
                [ngModel]="displayHikeBikeThreshold()"
                (ngModelChange)="onHikeBikeThresholdChange($event)"
                placeholder="e.g. {{ distanceUnit() === 'miles' ? '3.7' : '6.0' }}"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
              />
              <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">
                @if (distanceUnit() === 'miles') {
                  mph ({{ hikeBikeThresholdKmh().toFixed(1) }} km/h)
                } @else {
                  km/h ({{ thresholdMph() }} mph)
                }
              </span>
            </div>
            <p class="text-[10px] text-slate-500 mt-1">
              If riding speed drops below this threshold even with Climb Surge, you jump off and push the bike.
            </p>
          </div>

          <!-- 4. Average Hike-a-Bike Speed -->
          <div>
            <div class="flex items-center justify-between text-xs mb-1">
              <label for="hab-base-speed-input" class="text-slate-300 font-medium">Average Hike-a-Bike Speed (Flat)</label>
              <span class="text-[10px] text-teal-400 font-mono">base walking</span>
            </div>
            <div class="relative">
              <input
                id="hab-base-speed-input"
                type="number"
                [min]="distanceUnit() === 'miles' ? 0.5 : 1"
                [max]="distanceUnit() === 'miles' ? 5 : 8"
                [step]="distanceUnit() === 'miles' ? 0.1 : 0.5"
                [ngModel]="displayHikeBikeBaseSpeed()"
                (ngModelChange)="onHikeBikeBaseSpeedChange($event)"
                placeholder="e.g. {{ distanceUnit() === 'miles' ? '2.5' : '4.0' }}"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
              />
              <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">
                @if (distanceUnit() === 'miles') {
                  mph ({{ hikeBikeBaseSpeedKmh().toFixed(1) }} km/h)
                } @else {
                  km/h ({{ baseSpeedMph() }} mph)
                }
              </span>
            </div>
            <p class="text-[10px] text-slate-500 mt-1">
              Enter your base walking speed while pushing your loaded bike on flat ground. The app automatically scales this down for you based on climb gradient (e.g. ~62% speed at 20% grade), trail surface, and rig weight.
            </p>
          </div>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block'
  }
})
export class SettingsPaceEtaComponent {
  readonly paceMode = input<PaceMode>('power');
  readonly riderPowerWatts = input<number>(100);
  readonly effectivePowerWatts = input<number>(100);
  readonly smartPowerWindowMinutes = input<SmartPowerWindowMinutes>(60);
  readonly smartPowerEstimate = input<SmartPowerEstimate>({
    watts: 100,
    confidence: 'insufficient',
    usingFallback: true,
    windowMinutes: 60,
    movingMinutesUsed: 0,
    movingHours24h: 0,
    sampleCount: 0,
    pointCount24h: 0,
    rawMechanicalWatts: null,
    trendDeltaWatts: null,
    lastPointTimestamp: null
  });
  readonly telemetryPointCount = input<number>(0);
  readonly displaySpeed = input<number>(10.5);
  readonly speedUnit = input<string>('mph');
  readonly distanceUnit = input<DistanceUnit>('miles');

  readonly climbSurgePercent = input<number>(10);
  readonly climbSurgeWattsDelta = input<number>(10);
  readonly maxClimbSurgePowerWatts = input<number>(110);
  readonly climbSurgeDurationMinutes = input<number>(10);

  readonly displayHikeBikeThreshold = input<number>(3.7);
  readonly hikeBikeThresholdKmh = input<number>(6.0);
  readonly displayHikeBikeBaseSpeed = input<number>(2.5);
  readonly hikeBikeBaseSpeedKmh = input<number>(4.0);

  readonly paceModeChange = output<PaceMode>();
  readonly smartWindowChange = output<SmartPowerWindowMinutes>();
  readonly fallbackPowerChange = output<number>();
  readonly clear24hTelemetry = output<void>();
  readonly climbSurgePercentChange = output<number>();
  readonly climbSurgeDurationMinutesChange = output<number>();
  readonly hikeBikeThresholdChange = output<number>();
  readonly hikeBikeBaseSpeedChange = output<number>();

  readonly isPhysicsMode = computed(() => isPhysicsPaceMode(this.paceMode()));
  readonly fixedPowerCohortHint = computed(() => this.classifyPowerCohort(this.riderPowerWatts()));
  readonly powerCohortHint = computed(() => this.classifyPowerCohort(this.effectivePowerWatts()));
  readonly thresholdMph = computed(() =>
    (this.hikeBikeThresholdKmh() * MILES_PER_KM).toFixed(1)
  );
  readonly baseSpeedMph = computed(() =>
    (this.hikeBikeBaseSpeedKmh() * MILES_PER_KM).toFixed(1)
  );

  private classifyPowerCohort(watts: number): string {
    if (watts < 80) return 'Touring pace (~25d+ TD)';
    if (watts <= 95) return 'Median finisher (P50 • ~21–24d TD)';
    if (watts <= 115) return 'Strong finisher (P75–P90 • ~17–20d TD)';
    if (watts <= 140) return 'Fast racer (Top 5% • ~14–16d TD)';
    if (watts <= 175) return 'Elite winner pace (P99+ • ~11–13d TD)';
    if (watts <= 210) return 'All-time record ceiling (~11d TD)';
    return 'Single-climb / short-event pace (> multi-day human limit)';
  }

  onSetPaceMode(mode: PaceMode): void {
    this.paceModeChange.emit(mode);
  }

  onSmartWindowChange(minutes: SmartPowerWindowMinutes): void {
    this.smartWindowChange.emit(minutes);
  }

  onFallbackPowerChange(value: number): void {
    if (value !== null && value !== undefined && !isNaN(value)) {
      this.fallbackPowerChange.emit(value);
    }
  }

  onClimbSurgePercentChange(value: number): void {
    if (value !== null && value !== undefined && !isNaN(value)) {
      this.climbSurgePercentChange.emit(value);
    }
  }

  onClimbSurgeDurationMinutesChange(value: number): void {
    if (value !== null && value !== undefined && !isNaN(value)) {
      this.climbSurgeDurationMinutesChange.emit(value);
    }
  }

  onHikeBikeThresholdChange(value: number): void {
    if (value !== null && value !== undefined && !isNaN(value)) {
      this.hikeBikeThresholdChange.emit(value);
    }
  }

  onHikeBikeBaseSpeedChange(value: number): void {
    if (value !== null && value !== undefined && !isNaN(value)) {
      this.hikeBikeBaseSpeedChange.emit(value);
    }
  }
}
