import { ChangeDetectionStrategy, Component, HostListener, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MILES_PER_KM } from '../../data/math/units';
import {
  SIM_MAX_TIME_SCALE,
  SIM_MIN_TIME_SCALE,
  SIM_TIME_SCALE_STEPS,
  SimulatorMode
} from '../../data/models/ride-cockpit.model';
import { DistanceUnit } from '../../data/models/settings.model';

@Component({
  selector: 'app-ride-simulator-modal',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (isOpen()) {
      <div
        class="fixed inset-0 z-40"
        aria-hidden="true"
        (click)="onToggleOpenClick()"
      ></div>
      <div
        data-testid="simulator-modal"
        role="dialog"
        aria-modal="true"
        aria-label="GPS Simulator"
        [ngClass]="position() === 'top'
          ? 'top-full mt-2 inset-x-0 mx-auto sm:inset-x-auto sm:mx-0 sm:right-0'
          : 'bottom-20 sm:bottom-16 inset-x-0 mx-auto sm:inset-x-auto sm:mx-0 sm:right-0'"
        class="absolute w-72 sm:w-80 max-w-[calc(100vw-2rem)] bg-slate-900/95 backdrop-blur-xl border border-slate-700 rounded-2xl p-4 shadow-2xl flex flex-col gap-3 animate-in fade-in duration-150 z-50 pointer-events-auto"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-1.5">
            <span aria-hidden="true">🎮</span> GPS Simulator
          </span>
          <div class="flex items-center gap-1.5">
            @if (elapsedSimSeconds() > 0) {
              <span
                data-testid="sim-elapsed-clock"
                class="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] font-mono text-amber-300"
                title="Simulated elapsed ride time"
              >
                +{{ formattedElapsedSim() }}
              </span>
            }
            <button
              type="button"
              (click)="onToggleOpenClick()"
              class="text-slate-400 hover:text-slate-200 text-xs p-1 cursor-pointer"
              aria-label="Close GPS Simulator modal"
            >
              ✕
            </button>
          </div>
        </div>

        <!-- Speed / Power Mode Switcher -->
        <div
          data-testid="sim-mode-toggle"
          class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-950/90 border border-slate-800"
          role="group"
          aria-label="Simulator pacing mode"
        >
          <button
            type="button"
            data-testid="sim-mode-power"
            (click)="onSelectMode('power')"
            [attr.aria-pressed]="mode() === 'power'"
            class="py-1.5 px-2 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer flex items-center justify-center gap-1 border"
            [ngClass]="mode() === 'power'
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/60 shadow-sm'
              : 'bg-transparent text-slate-400 hover:text-slate-200 border-transparent'"
          >
            <span aria-hidden="true">⚡</span> Power
          </button>
          <button
            type="button"
            data-testid="sim-mode-speed"
            (click)="onSelectMode('speed')"
            [attr.aria-pressed]="mode() === 'speed'"
            class="py-1.5 px-2 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer flex items-center justify-center gap-1 border"
            [ngClass]="mode() === 'speed'
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60 shadow-sm'
              : 'bg-transparent text-slate-400 hover:text-slate-200 border-transparent'"
          >
            <span aria-hidden="true">💨</span> Speed
          </button>
        </div>

        @if (mode() === 'power') {
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <label for="sim-power-input" class="text-[10px] uppercase font-mono text-slate-400">
                Power (W)
              </label>
              <span
                data-testid="sim-power-preview-speed"
                class="text-[10px] font-mono text-cyan-300"
                title="Estimated rider speed on current grade and surface at this power"
              >
                @if (previewSpeedKph() > 0) {
                  ~{{ formattedPreviewSpeed() }} here
                }
              </span>
            </div>
            <div class="flex items-center gap-1">
              <button
                type="button"
                data-testid="sim-power-minus-50"
                (click)="onAdjustPower(-50)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Decrease simulated power by 50 W"
              >
                -50
              </button>
              <button
                type="button"
                data-testid="sim-power-minus-10"
                (click)="onAdjustPower(-10)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Decrease simulated power by 10 W"
              >
                -10
              </button>
              <input
                id="sim-power-input"
                type="number"
                min="0"
                max="1500"
                step="10"
                data-testid="sim-power-input"
                [value]="powerWatts()"
                (input)="onPowerInput($event)"
                class="w-16 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:border-emerald-500 text-center shrink-0"
                title="Simulated rider power (W)"
              />
              <button
                type="button"
                data-testid="sim-power-plus-10"
                (click)="onAdjustPower(10)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Increase simulated power by 10 W"
              >
                +10
              </button>
              <button
                type="button"
                data-testid="sim-power-plus-50"
                (click)="onAdjustPower(50)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Increase simulated power by 50 W"
              >
                +50
              </button>
            </div>
          </div>
        } @else {
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <label for="sim-speed-input" class="text-[10px] uppercase font-mono text-slate-400">
                Speed (km/h)
              </label>
              @if (unit() === 'miles') {
                <span class="text-[10px] font-mono text-slate-400">
                  {{ (speed() * milesPerKm).toFixed(1) }} mph
                </span>
              }
            </div>
            <div class="flex items-center gap-1">
              <button
                type="button"
                data-testid="sim-speed-minus-25"
                (click)="onAdjustSpeed(-25)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Decrease speed by 25 km/h"
              >
                -25
              </button>

              <button
                type="button"
                data-testid="sim-speed-minus-5"
                (click)="onAdjustSpeed(-5)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Decrease speed by 5 km/h"
              >
                -5
              </button>

              <input
                id="sim-speed-input"
                type="number"
                min="0"
                step="1"
                data-testid="sim-speed-input"
                [value]="speed()"
                (input)="onSpeedInput($event)"
                class="w-16 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:border-emerald-500 text-center shrink-0"
                title="Current speed (km/h)"
              />

              <button
                type="button"
                data-testid="sim-speed-plus-5"
                (click)="onAdjustSpeed(5)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Increase speed by 5 km/h"
              >
                +5
              </button>

              <button
                type="button"
                data-testid="sim-speed-plus-25"
                (click)="onAdjustSpeed(25)"
                class="flex-1 py-1.5 px-1 bg-slate-800 hover:bg-slate-700 text-slate-200 active:scale-95 rounded text-[11px] font-mono font-semibold transition cursor-pointer text-center"
                title="Increase speed by 25 km/h"
              >
                +25
              </button>
            </div>
          </div>
        }

        <!-- Time Passage Dial (1x, 2x, 4x, ...) -->
        <div class="flex flex-col gap-1.5 pt-1.5 border-t border-slate-800/80">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] uppercase font-mono text-slate-400">
              Time Speed
            </span>
            <span
              data-testid="sim-timescale-hint"
              class="text-[10px] font-mono"
              [ngClass]="timeScale() > 1 ? 'text-amber-300' : 'text-slate-400'"
            >
              1s = {{ timeScale() }}s
            </span>
          </div>
          <div data-testid="sim-timescale-dial" class="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="sim-timescale-halve"
              (click)="onHalveTimeScale()"
              [disabled]="timeScale() <= minTimeScale"
              class="w-9 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-slate-200 active:scale-95 rounded-lg text-xs font-mono font-bold transition cursor-pointer text-center shrink-0"
              title="Halve time speed (÷2)"
              aria-label="Halve simulated time speed"
            >
              −
            </button>

            <div
              class="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 flex flex-col items-center gap-1"
              role="group"
              aria-label="Time passage multiplier dial"
            >
              <div class="flex items-baseline gap-1">
                <span
                  data-testid="sim-timescale-value"
                  class="text-sm font-mono font-black tracking-tight"
                  [ngClass]="timeScale() > 1 ? 'text-amber-300' : 'text-emerald-400'"
                >
                  {{ timeScale() }}x
                </span>
                <span class="text-[9px] font-mono text-slate-400 uppercase">warp</span>
              </div>
              <div class="w-full flex items-center gap-0.5 px-0.5">
                @for (step of timeScaleSteps; track step) {
                  <button
                    type="button"
                    (click)="onSelectTimeScale(step)"
                    [title]="step + 'x time speed'"
                    [attr.aria-label]="step + 'x time speed'"
                    class="flex-1 h-1.5 rounded-full transition-colors cursor-pointer"
                    [ngClass]="step <= timeScale()
                      ? (timeScale() > 1 ? 'bg-amber-400' : 'bg-emerald-400')
                      : 'bg-slate-800 hover:bg-slate-700'"
                  ></button>
                }
              </div>
            </div>

            <button
              type="button"
              data-testid="sim-timescale-double"
              (click)="onDoubleTimeScale()"
              [disabled]="timeScale() >= maxTimeScale"
              class="w-9 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-slate-200 active:scale-95 rounded-lg text-xs font-mono font-bold transition cursor-pointer text-center shrink-0"
              title="Double time speed (×2)"
              aria-label="Double simulated time speed"
            >
              +
            </button>
          </div>
        </div>

        <div class="flex items-center gap-2 pt-1 border-t border-slate-800">
          <button
            type="button"
            data-testid="sim-play-stop-btn"
            (click)="onTogglePlayClick()"
            [ngClass]="isRunning() ? 'bg-rose-500 hover:bg-rose-400 text-slate-950' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'"
            class="flex-1 py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer shadow-lg"
          >
            @if (isRunning()) {
              <span aria-hidden="true">⏹️</span> Stop
            } @else {
              <span aria-hidden="true">▶️</span> Play
            }
          </button>
          <button
            type="button"
            data-testid="sim-reset-btn"
            (click)="onResetClick()"
            class="py-2 px-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-mono transition cursor-pointer"
            title="Reset to route start"
          >
            ↺ Reset
          </button>
        </div>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents'
  }
})
export class RideSimulatorModalComponent {
  readonly isOpen = input<boolean>(false);
  readonly isRunning = input<boolean>(false);
  readonly mode = input<SimulatorMode>('speed');
  readonly speed = input<number>(15);
  readonly powerWatts = input<number>(150);
  readonly timeScale = input<number>(1);
  readonly previewSpeedKph = input<number>(0);
  readonly elapsedSimSeconds = input<number>(0);
  readonly unit = input<DistanceUnit>('km');
  readonly position = input<'top' | 'bottom'>('top');

  readonly toggleOpen = output<void>();
  readonly modeChange = output<SimulatorMode>();
  readonly speedChange = output<number>();
  readonly powerChange = output<number>();
  readonly timeScaleChange = output<number>();
  readonly togglePlay = output<void>();
  readonly reset = output<void>();

  readonly minTimeScale = SIM_MIN_TIME_SCALE;
  readonly maxTimeScale = SIM_MAX_TIME_SCALE;
  readonly timeScaleSteps = SIM_TIME_SCALE_STEPS;
  readonly milesPerKm = MILES_PER_KM;

  readonly formattedPreviewSpeed = computed(() => {
    const spd = Math.max(0, this.previewSpeedKph());
    if (this.unit() === 'miles') {
      return `${(spd * MILES_PER_KM).toFixed(1)} mph`;
    }
    return `${spd.toFixed(1)} km/h`;
  });

  readonly formattedElapsedSim = computed(() => {
    const total = Math.max(0, Math.round(this.elapsedSimSeconds()));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  });

  onSelectMode(nextMode: SimulatorMode): void {
    this.modeChange.emit(nextMode);
  }

  onSpeedInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    const val = Number(target.value);
    if (Number.isFinite(val)) {
      this.speedChange.emit(Math.max(0, val));
    }
  }

  onAdjustSpeed(delta: number): void {
    this.speedChange.emit(Math.max(0, this.speed() + delta));
  }

  onPowerInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    const val = Number(target.value);
    if (Number.isFinite(val)) {
      this.powerChange.emit(Math.max(0, Math.min(1500, Math.round(val))));
    }
  }

  onAdjustPower(delta: number): void {
    this.powerChange.emit(Math.max(0, Math.min(1500, Math.round(this.powerWatts() + delta))));
  }

  onDoubleTimeScale(): void {
    this.timeScaleChange.emit(Math.min(this.maxTimeScale, Math.max(this.minTimeScale, this.timeScale() * 2)));
  }

  onHalveTimeScale(): void {
    this.timeScaleChange.emit(Math.max(this.minTimeScale, Math.round(this.timeScale() / 2)));
  }

  onSelectTimeScale(scale: number): void {
    this.timeScaleChange.emit(Math.max(this.minTimeScale, Math.min(this.maxTimeScale, scale)));
  }

  onTogglePlayClick(): void {
    this.togglePlay.emit();
  }

  onResetClick(): void {
    this.reset.emit();
  }

  onToggleOpenClick(): void {
    this.toggleOpen.emit();
  }

  @HostListener('window:keydown.escape')
  onEscapeKey(): void {
    if (this.isOpen()) {
      this.toggleOpen.emit();
    }
  }
}
