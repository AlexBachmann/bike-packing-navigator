import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatDurationHours } from '../../data/math/units';
import { PaceMode, SmartPowerWindowMinutes } from '../../data/models/settings.model';
import { DayScheduleSummary, NutrientTargets } from '../../data/models/resupply.model';

@Component({
  selector: 'app-resupply-nutrient-demands',
  standalone: true,
  imports: [FormsModule],
  template: `
    <section
      class="bg-slate-900/90 rounded-2xl border border-slate-800 p-4 shadow-xl backdrop-blur-sm space-y-4"
    >
      <div class="flex items-center justify-between">
        <div>
          <h2
            class="text-sm font-black uppercase tracking-wider text-slate-300 flex items-center gap-2"
          >
            <span aria-hidden="true">⚙️</span>
            <span>Nutritional Demand Settings</span>
          </h2>
          <p class="text-xs text-slate-400 mt-0.5">
            Rider physiology, power physics, and sleep schedule for computing demand
          </p>
        </div>
      </div>

      <div
        class="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-950/60 p-2.5 rounded-xl border border-slate-800 text-center"
      >
        <div>
          @if (paceMode() === 'smart') {
            <div class="text-[10px] font-bold text-slate-400 uppercase">✨ Smart ({{ smartWindowMinutes() }}m)</div>
            <div
              class="text-xs font-black font-mono mt-0.5 flex items-center justify-center gap-1"
              [class]="smartUsingFallback() ? 'text-amber-300' : 'text-violet-300'"
            >
              <span>~{{ riderPowerWatts() }} W</span>
              <span class="text-[9px] px-1 rounded bg-slate-800">{{ smartUsingFallback() ? 'BASE' : 'AUTO' }}</span>
            </div>
          } @else {
            <div class="text-[10px] font-bold text-slate-400 uppercase">
              {{ paceMode() === 'speed' ? '⚡ Ref Power' : '⚡ Fixed Power' }}
            </div>
            <div class="text-xs font-black font-mono text-emerald-400 mt-0.5">
              {{ riderPowerWatts() }} W
            </div>
          }
        </div>
        <div>
          <div class="text-[10px] font-bold text-slate-400 uppercase">⚖️ Rig Weight</div>
          <div class="text-xs font-black font-mono text-emerald-400 mt-0.5">
            {{ totalSystemMassKg() }} kg
          </div>
        </div>
        <div>
          <div class="text-[10px] font-bold text-slate-400 uppercase">🚴 Riding Speed</div>
          <div class="text-xs font-black font-mono text-emerald-400 mt-0.5">
            {{ displaySpeed() }} {{ speedUnit() }}
          </div>
        </div>
        <div>
          <div class="text-[10px] font-bold text-slate-400 uppercase">⏱️ Riding Time</div>
          <div class="text-xs font-black font-mono text-emerald-400 mt-0.5">
            {{ dayScheduleSummary().ridingHours }}h
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div class="space-y-1.5">
          <div class="flex justify-between items-center text-xs">
            <label for="resupply-riding-pct" class="text-slate-300 font-bold flex items-center gap-1.5">
              <span aria-hidden="true">🚴</span>
              <span>Daily Riding %</span>
            </label>
            <span class="font-mono font-bold text-emerald-400">
              {{ dailyRidingPercent() }}% ({{ ((24 * dailyRidingPercent()) / 100).toFixed(1) }}h/day)
            </span>
          </div>
          <input
            id="resupply-riding-pct"
            type="range"
            min="20"
            max="85"
            step="5"
            [ngModel]="dailyRidingPercent()"
            (ngModelChange)="ridingPercentChange.emit($event)"
            class="w-full h-2 bg-slate-950 rounded-lg cursor-pointer"
          />
        </div>

        <div class="space-y-1.5">
          <div class="flex justify-between items-center text-xs">
            <label for="resupply-sleep-hours" class="text-slate-300 font-bold flex items-center gap-1.5">
              <span aria-hidden="true">⛺</span>
              <span>Target Sleep</span>
            </label>
            <span class="font-mono font-bold text-emerald-400">
              {{ targetSleepHours() }}h (+1.0h prep/wake)
            </span>
          </div>
          <input
            id="resupply-sleep-hours"
            type="range"
            min="2"
            max="12"
            step="0.5"
            [ngModel]="targetSleepHours()"
            (ngModelChange)="sleepHoursChange.emit($event)"
            class="w-full h-2 bg-slate-950 rounded-lg cursor-pointer"
          />
        </div>
      </div>

      <div class="bg-slate-950/80 p-3 rounded-xl border border-slate-800/90 space-y-2">
        <div
          class="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between"
        >
          <span><span aria-hidden="true">📅 </span>Forward Day Schedule Timeline</span>
          @if (dayScheduleSummary().arrivesAfterNightfall) {
            <span class="text-amber-400 text-[10px] font-bold">
              <span aria-hidden="true">🌙 </span>Nightfall Trigger Active (~21:00)
            </span>
          }
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
          <div class="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
            <div class="text-slate-400 text-[10px]">Riding</div>
            <div class="font-black font-mono text-emerald-400 mt-0.5">
              {{ dayScheduleSummary().ridingHours }}h
            </div>
          </div>
          <div class="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
            <div class="text-slate-400 text-[10px]">Day Rest Stops</div>
            <div class="font-black font-mono text-slate-200 mt-0.5">
              {{ dayScheduleSummary().daytimeOffBikeHours }}h
            </div>
          </div>
          <div class="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
            <div class="text-slate-400 text-[10px]">Sleep Block</div>
            <div class="font-black font-mono text-indigo-300 mt-0.5">
              {{ dayScheduleSummary().sleepHours + dayScheduleSummary().prepWakeHours }}h
            </div>
          </div>
          <div class="bg-slate-900/60 p-2 rounded-lg border border-slate-800">
            <div class="text-slate-400 text-[10px]">Total Push</div>
            <div class="font-black font-mono text-cyan-300 mt-0.5">
              {{ dayScheduleSummary().totalElapsedHours }}h
            </div>
          </div>
        </div>

        <div class="text-[11px] text-slate-400 leading-relaxed pt-1">
          Estimated total time:
          <span class="text-white font-bold">{{
            formatDuration(dayScheduleSummary().totalElapsedHours)
          }}</span>
          across
          <span class="text-emerald-400 font-bold">{{
            dayScheduleSummary().sleepCyclesCount
          }}</span>
          sleep cycle(s). Sleep blocks trigger at nightfall (~21:00 dusk) with 30m camp setup and
          30m morning wake routine.
        </div>
      </div>

      <div
        class="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div class="flex items-center gap-3">
          <div
            class="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-2xl shrink-0"
            aria-hidden="true"
          >
            🔥
          </div>
          <div>
            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Needed Caloric Expenditure
            </div>
            <div class="flex items-baseline gap-2 mt-0.5">
              <span
                class="text-3xl font-black font-mono text-emerald-400"
                data-testid="needed-calories-display"
              >
                {{ nutrientTargets().totalCaloriesTarget.toLocaleString() }}
              </span>
              <span class="text-xs font-black text-slate-400 uppercase font-mono">kcal</span>
              @if (safetyBufferPercent() !== 0) {
                <span
                  class="px-2 py-0.5 rounded-full text-[10px] font-black border font-mono"
                  [class]="
                    safetyBufferPercent() > 0
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  "
                >
                  {{ safetyBufferPercent() > 0 ? '+' : '' }}{{ safetyBufferPercent() }}%
                </span>
              }
            </div>
            <div class="text-[11px] text-slate-400 mt-1">
              Base:
              <span class="font-mono text-slate-300">{{
                nutrientTargets().baseCalories.toLocaleString()
              }}</span>
              kcal (on-bike + BMR)
              @if (nutrientTargets().safetyBufferCalories !== 0) {
                <span class="mx-1 text-slate-600" aria-hidden="true">•</span>
                <span>Buffer: </span>
                <span
                  class="font-mono font-bold"
                  [class]="
                    nutrientTargets().safetyBufferCalories > 0
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  "
                >
                  {{ nutrientTargets().safetyBufferCalories > 0 ? '+' : ''
                  }}{{ nutrientTargets().safetyBufferCalories.toLocaleString() }} kcal
                </span>
              }
            </div>
          </div>
        </div>

        <div
          class="flex items-center gap-2 bg-slate-900/90 p-2 rounded-xl border border-slate-800 shrink-0 self-start sm:self-auto"
        >
          <button
            type="button"
            (click)="adjustBufferPercent.emit(-5)"
            class="w-9 h-9 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold border border-slate-700 flex items-center justify-center text-sm active:scale-95 transition cursor-pointer"
            title="Decrease safety buffer by 5%"
            aria-label="Decrease safety buffer by 5%"
            data-testid="buffer-decrement-btn"
          >
            −
          </button>
          <div class="text-center min-w-[76px] px-2 py-0.5" data-testid="buffer-setting-display">
            <div
              class="text-sm font-black font-mono"
              [class]="
                safetyBufferPercent() > 0
                  ? 'text-emerald-400'
                  : safetyBufferPercent() < 0
                    ? 'text-amber-400'
                    : 'text-slate-200'
              "
            >
              {{ safetyBufferPercent() > 0 ? '+' : '' }}{{ safetyBufferPercent() }}%
            </div>
            <div class="text-[9px] font-bold text-slate-400 uppercase tracking-tight">
              {{
                safetyBufferPercent() > 0
                  ? 'Safety Buffer'
                  : safetyBufferPercent() < 0
                    ? 'Deficit Buffer'
                    : 'Buffer'
              }}
            </div>
          </div>
          <button
            type="button"
            (click)="adjustBufferPercent.emit(5)"
            class="w-9 h-9 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold border border-slate-700 flex items-center justify-center text-sm active:scale-95 transition cursor-pointer"
            title="Increase safety buffer by 5%"
            aria-label="Increase safety buffer by 5%"
            data-testid="buffer-increment-btn"
          >
            +
          </button>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
        <div class="bg-slate-950/60 p-2 rounded-xl border border-slate-800">
          <div class="text-slate-400 text-[10px] font-bold">🍞 Carbs (55%)</div>
          <div class="font-black font-mono text-amber-300 mt-0.5">
            {{ nutrientTargets().carbsTargetGrams }} g
          </div>
        </div>
        <div class="bg-slate-950/60 p-2 rounded-xl border border-slate-800">
          <div class="text-slate-400 text-[10px] font-bold">🥩 Protein (15%)</div>
          <div class="font-black font-mono text-rose-300 mt-0.5">
            {{ nutrientTargets().proteinTargetGrams }} g
          </div>
        </div>
        <div class="bg-slate-950/60 p-2 rounded-xl border border-slate-800">
          <div class="text-slate-400 text-[10px] font-bold">🥑 Fats (30%)</div>
          <div class="font-black font-mono text-yellow-300 mt-0.5">
            {{ nutrientTargets().fatTargetGrams }} g
          </div>
        </div>
        <div class="bg-slate-950/60 p-2 rounded-xl border border-slate-800">
          <div class="text-slate-400 text-[10px] font-bold">🧂 Sodium/Salts</div>
          <div class="font-black font-mono text-cyan-300 mt-0.5">
            {{ nutrientTargets().sodiumTargetMg }} mg
          </div>
        </div>
        <div class="bg-slate-950/60 p-2 rounded-xl border border-slate-800">
          <div class="text-slate-400 text-[10px] font-bold">🍌 Potassium</div>
          <div class="font-black font-mono text-emerald-300 mt-0.5">
            {{ nutrientTargets().potassiumTargetMg }} mg
          </div>
        </div>
        <div class="bg-slate-950/60 p-2 rounded-xl border border-slate-800">
          <div class="text-slate-400 text-[10px] font-bold">🥜 Magnesium</div>
          <div class="font-black font-mono text-purple-300 mt-0.5">
            {{ nutrientTargets().magnesiumTargetMg }} mg
          </div>
        </div>
        <div class="bg-slate-950/60 p-2 rounded-xl border border-slate-800 col-span-2">
          <div class="text-slate-400 text-[10px] font-bold flex items-center justify-center gap-1.5">
            <span>💧 Hydration</span>
            @if (nutrientTargets().weatherAdjusted) {
              <span
                class="px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-700/70 text-[8.5px] font-mono"
                data-testid="weather-adjusted-hydration-badge"
              >
                Weather-scaled
              </span>
            }
          </div>
          <div class="font-black font-mono text-blue-300 mt-0.5">
            {{ (nutrientTargets().fluidsTargetMl / 1000).toFixed(1) }} L ({{
              nutrientTargets().fluidsTargetMl
            }}
            ml)
          </div>
          @if (nutrientTargets().fluidRateMlPerHour) {
            <div class="text-[9px] font-mono text-slate-400 mt-0.5">
              {{ nutrientTargets().fluidRateMlPerHour }} mL/h • {{ nutrientTargets().sodiumRateMgPerHour }} mg Na/h
            </div>
          }
        </div>
      </div>

      @if (nutrientTargets().carbsPerHourGrams !== undefined && nutrientTargets().carbsPerHourGrams! > 0) {
        <div
          class="bg-slate-950/80 border rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
          [class]="giStatusBorderClass()"
          data-testid="gi-carb-oxidation-gauge"
        >
          <div class="flex items-center gap-2">
            <span aria-hidden="true">⚡</span>
            <span class="text-slate-300">GI Carb Rate:</span>
            <strong class="text-white">{{ nutrientTargets().carbsPerHourGrams }} g/hr</strong>
          </div>
          <span
            class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border"
            [class]="giStatusBadgeClass()"
          >
            {{ giStatusLabel() }}
          </span>
        </div>
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class ResupplyNutrientDemandsComponent {
  readonly dailyRidingPercent = input.required<number>();
  readonly targetSleepHours = input.required<number>();
  readonly dayScheduleSummary = input.required<DayScheduleSummary>();
  readonly nutrientTargets = input.required<NutrientTargets>();
  readonly safetyBufferPercent = input.required<number>();
  readonly riderPowerWatts = input<number>(0);
  readonly paceMode = input<PaceMode>('power');
  readonly smartUsingFallback = input<boolean>(false);
  readonly smartWindowMinutes = input<SmartPowerWindowMinutes>(60);
  readonly totalSystemMassKg = input<number>(0);
  readonly displaySpeed = input<number | string>(0);
  readonly speedUnit = input<string>('');

  readonly ridingPercentChange = output<number>();
  readonly sleepHoursChange = output<number>();
  readonly adjustBufferPercent = output<number>();
  readonly adjustCalories = output<number>();

  formatDuration(hours: number): string {
    return formatDurationHours(hours);
  }

  giStatusBorderClass(): string {
    const s = this.nutrientTargets().giOxidationStatus;
    if (s === 'excess') return 'border-rose-500/70 bg-rose-950/20';
    if (s === 'high') return 'border-amber-500/70 bg-amber-950/20';
    if (s === 'optimal') return 'border-emerald-500/60 bg-emerald-950/15';
    return 'border-slate-700';
  }

  giStatusBadgeClass(): string {
    const s = this.nutrientTargets().giOxidationStatus;
    if (s === 'excess') return 'bg-rose-950 text-rose-300 border-rose-600';
    if (s === 'high') return 'bg-amber-950 text-amber-300 border-amber-600';
    if (s === 'optimal') return 'bg-emerald-950 text-emerald-300 border-emerald-600';
    return 'bg-slate-800 text-slate-300 border-slate-700';
  }

  giStatusLabel(): string {
    const s = this.nutrientTargets().giOxidationStatus;
    if (s === 'excess') return 'Excess (>110g/h)';
    if (s === 'high') return 'High (90-110g/h)';
    if (s === 'optimal') return 'Optimal (45-90g/h)';
    return 'Low (<45g/h)';
  }
}
