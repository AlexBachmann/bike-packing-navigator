import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RiderSex, WeightUnit } from '../../data/models/settings.model';
import { LBS_PER_KG } from '../../data/math/units';

@Component({
  selector: 'app-settings-rider-rig',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
      <div class="flex items-center justify-between mb-3">
        <div>
          <h2 class="font-bold text-white text-sm flex items-center gap-1.5">
            <span aria-hidden="true">🚴</span>
            <span>Rider & Rig Setup</span>
          </h2>
          <p class="text-[11px] text-slate-400 mt-0.5">Stored in local storage for climb power & water planning.</p>
        </div>

        <button
          type="button"
          (click)="toggleWeightUnit.emit()"
          class="px-2.5 py-1 rounded bg-slate-800 border border-slate-700 hover:border-slate-600 text-xs font-mono font-semibold text-emerald-400 flex items-center gap-1 cursor-pointer transition"
        >
          <span>Unit:</span>
          <span class="text-white">{{ weightUnit() === 'kg' ? 'KG' : 'LBS' }}</span>
        </button>
      </div>

      <div class="space-y-3.5">
        <!-- 1. Rider Weight -->
        <div>
          <div class="flex items-center justify-between text-xs mb-1">
            <label for="rider-weight-input" class="text-slate-300 font-medium">Rider Weight</label>
            <span class="text-[10px] text-slate-500 font-mono">in {{ weightUnit() }}</span>
          </div>
          <div class="relative">
            <input
              id="rider-weight-input"
              type="number"
              [min]="riderBounds().min"
              [max]="riderBounds().max"
              step="0.5"
              [ngModel]="riderWeight()"
              (ngModelChange)="onRiderWeightChange($event)"
              placeholder="e.g. {{ weightUnit() === 'kg' ? '75.0' : '165.0' }}"
              class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
            />
            <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">{{ weightUnit() }}</span>
          </div>
        </div>

        <!-- 2. Bike Weight (dry, without water/food) -->
        <div>
          <div class="flex items-center justify-between text-xs mb-1">
            <label for="bike-weight-input" class="text-slate-300 font-medium">Bike Weight (Dry)</label>
            <span class="text-[10px] text-slate-500 font-mono">without water & food</span>
          </div>
          <div class="relative">
            <input
              id="bike-weight-input"
              type="number"
              [min]="bikeBounds().min"
              [max]="bikeBounds().max"
              step="0.1"
              [ngModel]="bikeWeight()"
              (ngModelChange)="onBikeWeightChange($event)"
              placeholder="e.g. {{ weightUnit() === 'kg' ? '12.5' : '27.5' }}"
              class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
            />
            <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">{{ weightUnit() }}</span>
          </div>
          <p class="text-[10px] text-slate-500 mt-1">Weight of bike + bags + gear (excluding consumable water and food).</p>
        </div>

        <!-- Optional Gear Weight Breakdown -->
        @if (gearWeight() !== null) {
          <div>
            <div class="flex items-center justify-between text-xs mb-1">
              <label for="gear-weight-input" class="text-slate-300 font-medium">Gear & Bags Weight</label>
              <span class="text-[10px] text-slate-500 font-mono">in {{ weightUnit() }}</span>
            </div>
            <div class="relative">
              <input
                id="gear-weight-input"
                type="number"
                [min]="0"
                [max]="gearMax()"
                step="0.1"
                [ngModel]="gearWeight()"
                (ngModelChange)="onGearWeightChange($event)"
                placeholder="e.g. {{ weightUnit() === 'kg' ? '5.0' : '11.0' }}"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
              />
              <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">{{ weightUnit() }}</span>
            </div>
            <p class="text-[10px] text-slate-500 mt-1">Dedicated bags, sleep kit, cook kit, and equipment.</p>
          </div>
        }

        <!-- 3. Water Capacity (in Liters) -->
        <div>
          <div class="flex items-center justify-between text-xs mb-1">
            <label for="water-capacity-input" class="text-slate-300 font-medium">Water Carrying Capacity</label>
            <span class="text-[10px] text-emerald-400 font-mono">in Liters</span>
          </div>
          <div class="relative">
            <input
              id="water-capacity-input"
              type="number"
              [min]="0"
              [max]="15"
              step="0.25"
              [ngModel]="waterCapacityLiters()"
              (ngModelChange)="onWaterCapacityChange($event)"
              placeholder="e.g. 4.0"
              class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
            />
            <span class="absolute right-3 top-2.5 text-xs font-mono text-slate-500">Liters (L)</span>
          </div>
          <p class="text-[10px] text-slate-500 mt-1">Total volume of bottles + bladder / hydration packs (1 L = 1 kg / 2.2 lbs).</p>
        </div>

        <!-- 4. BMR Demographics (Optional for Resupply Nutrition) -->
        <div class="pt-3 border-t border-slate-800/80 space-y-2">
          <div class="text-[11px] font-semibold text-slate-300">BMR Nutrition Demographics <span class="text-[10px] font-normal text-slate-500">(optional)</span></div>
          <div class="grid grid-cols-3 gap-2">
            <div>
              <label for="rider-height-input" class="block text-[10px] text-slate-400 mb-1">Height (cm)</label>
              <input
                id="rider-height-input"
                type="number"
                [min]="100"
                [max]="240"
                step="1"
                [ngModel]="riderHeightCm()"
                (ngModelChange)="onRiderHeightChange($event)"
                placeholder="175"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
            <div>
              <label for="rider-age-input" class="block text-[10px] text-slate-400 mb-1">Age (yrs)</label>
              <input
                id="rider-age-input"
                type="number"
                [min]="14"
                [max]="110"
                step="1"
                [ngModel]="riderAgeYears()"
                (ngModelChange)="onRiderAgeChange($event)"
                placeholder="35"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
            <div>
              <label for="rider-sex-select" class="block text-[10px] text-slate-400 mb-1">Sex</label>
              <select
                id="rider-sex-select"
                [ngModel]="riderSex()"
                (ngModelChange)="onRiderSexChange($event)"
                class="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-emerald-500 transition cursor-pointer"
              >
                <option value="male">Male</option>
                <option value="female">Female</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <!-- Total Rig Weight Summary Bar -->
      @if (totalLoadedWeight() !== null) {
        <div class="mt-4 pt-3 border-t border-slate-800 grid grid-cols-3 gap-2 text-center text-xs">
          <div class="bg-slate-950/60 p-2 rounded-lg border border-slate-800">
            <div class="text-[9px] uppercase font-mono text-slate-500">Water Wt</div>
            <div class="font-mono font-bold text-cyan-400 mt-0.5">{{ waterWeightInUnit() }} {{ weightUnit() }}</div>
          </div>
          <div class="bg-slate-950/60 p-2 rounded-lg border border-slate-800">
            <div class="text-[9px] uppercase font-mono text-slate-500">Base Rig</div>
            <div class="font-mono font-bold text-slate-300 mt-0.5">{{ totalBaseWeight() }} {{ weightUnit() }}</div>
          </div>
          <div class="bg-slate-950/60 p-2 rounded-lg border border-emerald-900/50">
            <div class="text-[9px] uppercase font-mono text-emerald-400">Total Loaded</div>
            <div class="font-mono font-bold text-emerald-300 mt-0.5">{{ totalLoadedWeight() }} {{ weightUnit() }}</div>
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
export class SettingsRiderRigComponent {
  readonly riderWeight = input<number | null>(null);
  readonly bikeWeight = input<number | null>(null);
  readonly gearWeight = input<number | null>(null);
  readonly waterCapacityLiters = input<number | null>(null);
  readonly riderHeightCm = input<number | null>(null);
  readonly riderAgeYears = input<number | null>(null);
  readonly riderSex = input<RiderSex>('male');
  readonly weightUnit = input<WeightUnit>('kg');
  readonly waterWeightInUnit = input<number>(0);
  readonly totalBaseWeight = input<number | null>(null);
  readonly totalLoadedWeight = input<number | null>(null);

  readonly toggleWeightUnit = output<void>();
  readonly riderWeightChange = output<number | null>();
  readonly bikeWeightChange = output<number | null>();
  readonly gearWeightChange = output<number | null>();
  readonly waterCapacityChange = output<number | null>();
  readonly riderHeightChange = output<number | null>();
  readonly riderAgeChange = output<number | null>();
  readonly riderSexChange = output<RiderSex>();

  readonly riderBounds = computed(() =>
    this.weightUnit() === 'lbs'
      ? { min: Math.round(30 * LBS_PER_KG), max: Math.round(250 * LBS_PER_KG) }
      : { min: 30, max: 250 }
  );

  readonly bikeBounds = computed(() =>
    this.weightUnit() === 'lbs'
      ? { min: Math.round(4 * LBS_PER_KG), max: Math.round(50 * LBS_PER_KG) }
      : { min: 4, max: 50 }
  );

  readonly gearMax = computed(() =>
    this.weightUnit() === 'lbs' ? Math.round(30 * LBS_PER_KG) : 30
  );

  onRiderWeightChange(value: number | null | undefined): void {
    if (value === null || value === undefined || isNaN(value) || value <= 0) {
      this.riderWeightChange.emit(null);
    } else {
      this.riderWeightChange.emit(value);
    }
  }

  onBikeWeightChange(value: number | null | undefined): void {
    if (value === null || value === undefined || isNaN(value) || value <= 0) {
      this.bikeWeightChange.emit(null);
    } else {
      this.bikeWeightChange.emit(value);
    }
  }

  onGearWeightChange(value: number | null | undefined): void {
    if (value === null || value === undefined || isNaN(value) || value < 0) {
      this.gearWeightChange.emit(null);
    } else {
      this.gearWeightChange.emit(value);
    }
  }

  onWaterCapacityChange(value: number | null | undefined): void {
    if (value === null || value === undefined || isNaN(value) || value < 0) {
      this.waterCapacityChange.emit(null);
    } else {
      this.waterCapacityChange.emit(value);
    }
  }

  onRiderHeightChange(value: number | null | undefined): void {
    if (value === null || value === undefined || isNaN(value) || value <= 0) {
      this.riderHeightChange.emit(null);
    } else {
      this.riderHeightChange.emit(value);
    }
  }

  onRiderAgeChange(value: number | null | undefined): void {
    if (value === null || value === undefined || isNaN(value) || value <= 0) {
      this.riderAgeChange.emit(null);
    } else {
      this.riderAgeChange.emit(Math.round(value));
    }
  }

  onRiderSexChange(sex: RiderSex): void {
    if (sex === 'male' || sex === 'female') {
      this.riderSexChange.emit(sex);
    }
  }
}
