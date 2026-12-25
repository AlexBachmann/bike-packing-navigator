import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NutrientFulfillment } from '../../data/models/resupply.model';

@Component({
  selector: 'app-resupply-fulfillment-gauges',
  standalone: true,
  template: `
    @if (!compact()) {
      <section
        class="bg-slate-900/90 rounded-2xl border border-slate-800 p-4 shadow-xl backdrop-blur-sm space-y-3"
      >
        <div class="flex items-center justify-between">
          <div>
            <h2
              class="text-sm font-black uppercase tracking-wider text-slate-300 flex items-center gap-2"
            >
              <span aria-hidden="true">📊</span>
              <span>Nutritional Fulfillment Gauges</span>
            </h2>
            <p class="text-xs text-slate-400 mt-0.5">
              Live tracking comparing packed food to push targets
            </p>
          </div>
        </div>

        <div class="space-y-2.5">
          @for (g of detailedRows(); track g.key) {
            <div class="space-y-1">
              <div class="flex justify-between items-center text-xs">
                <span class="font-bold text-slate-300">{{ g.label }}</span>
                <div class="flex items-center gap-2">
                  <span class="font-mono text-slate-400 text-[11px]">{{ g.valueLabel }}</span>
                  <span
                    class="font-mono font-black text-xs"
                    [class]="g.percentage >= 100 ? g.textClass : 'text-slate-200'"
                  >
                    {{ g.percentage }}%
                  </span>
                  @if (g.percentage > 100) {
                    <span
                      class="px-1.5 py-0.2 rounded-full text-[10px] font-black border"
                      [class]="g.surplusClass"
                    >
                      +{{ g.percentage - 100 }}% surplus
                    </span>
                  }
                </div>
              </div>
              <div class="h-2.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                <div
                  class="h-full rounded-full transition-all duration-300"
                  [class]="g.percentage >= 100 ? g.barFullClass : g.barClass"
                  [style.width.%]="g.percentage > 100 ? 100 : g.percentage"
                ></div>
              </div>
            </div>
          }
        </div>
      </section>
    } @else {
      <div
        class="sticky z-20 bg-slate-900/95 backdrop-blur-md border border-slate-800 rounded-xl p-2 shadow-lg"
        [style.top]="'var(--telemetry-header-height, 156px)'"
        data-testid="sticky-mini-fulfillment"
      >
        <div class="flex items-stretch gap-1 sm:gap-2">
          @for (g of compactRows(); track g.key) {
            <div
              class="flex-1 min-w-0 bg-slate-950/80 border border-slate-800/80 rounded-lg py-1 px-1.5 flex flex-col justify-between"
              [title]="g.title"
              [attr.data-testid]="'mini-gauge-' + g.key"
            >
              <div class="flex items-center justify-between text-[10px] sm:text-[11px] font-bold">
                <span class="text-slate-300 truncate">{{ g.shortLabel }}</span>
                <span
                  class="font-mono text-[10px] sm:text-[11px] font-black"
                  [class]="g.percentage >= 100 ? g.textClass : 'text-slate-200'"
                >
                  {{ g.percentage }}%@if (g.percentage >= 100) {
                    <span [class]="g.textClass" class="ml-0.5 font-bold">✓</span>
                  }
                </span>
              </div>
              <div class="h-1 bg-slate-900 rounded-full overflow-hidden mt-1">
                <div
                  class="h-full rounded-full transition-all duration-300"
                  [class]="g.percentage >= 100 ? g.barFullClass : g.barClass"
                  [style.width.%]="g.percentage > 100 ? 100 : g.percentage"
                ></div>
              </div>
            </div>
          }
        </div>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class ResupplyFulfillmentGaugesComponent {
  readonly fulfillment = input.required<NutrientFulfillment>();
  readonly compact = input<boolean>(false);

  detailedRows() {
    const f = this.fulfillment();
    return [
      {
        key: 'calories',
        label: '🔥 Calories',
        valueLabel: `${f.calories.current} / ${f.calories.target} kcal`,
        percentage: f.calories.percentage,
        textClass: 'text-emerald-400',
        surplusClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50',
        barClass: 'bg-emerald-500',
        barFullClass: 'bg-gradient-to-r from-emerald-500 to-cyan-400 shadow-[0_0_10px_rgba(52,211,153,0.5)]',
      },
      {
        key: 'protein',
        label: '🥩 Protein',
        valueLabel: `${f.protein.current} / ${f.protein.target} g`,
        percentage: f.protein.percentage,
        textClass: 'text-rose-400',
        surplusClass: 'bg-rose-500/20 text-rose-300 border-rose-500/50',
        barClass: 'bg-rose-500',
        barFullClass: 'bg-gradient-to-r from-rose-500 to-pink-400',
      },
      {
        key: 'fat',
        label: '🥑 Fats',
        valueLabel: `${f.fat.current} / ${f.fat.target} g`,
        percentage: f.fat.percentage,
        textClass: 'text-yellow-400',
        surplusClass: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/50',
        barClass: 'bg-yellow-500',
        barFullClass: 'bg-gradient-to-r from-yellow-500 to-amber-400',
      },
      {
        key: 'sodium',
        label: '🧂 Sodium / Salts',
        valueLabel: `${f.sodium.current} / ${f.sodium.target} mg`,
        percentage: f.sodium.percentage,
        textClass: 'text-cyan-400',
        surplusClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50',
        barClass: 'bg-cyan-500',
        barFullClass: 'bg-gradient-to-r from-cyan-500 to-blue-400',
      },
      {
        key: 'fluids',
        label: '💧 Hydration',
        valueLabel: `${(f.fluids.current / 1000).toFixed(1)} / ${(f.fluids.target / 1000).toFixed(1)} L`,
        percentage: f.fluids.percentage,
        textClass: 'text-blue-400',
        surplusClass: 'bg-blue-500/20 text-blue-300 border-blue-500/50',
        barClass: 'bg-blue-500',
        barFullClass: 'bg-gradient-to-r from-blue-500 to-indigo-400',
      },
    ];
  }

  compactRows() {
    const f = this.fulfillment();
    return [
      {
        key: 'calories',
        shortLabel: '🔥 Cal',
        title: `Calories: ${f.calories.current} / ${f.calories.target} kcal (${f.calories.percentage}%)`,
        percentage: f.calories.percentage,
        textClass: 'text-emerald-400',
        barClass: 'bg-emerald-500',
        barFullClass: 'bg-gradient-to-r from-emerald-500 to-teal-400',
      },
      {
        key: 'protein',
        shortLabel: '🥩 Prot',
        title: `Protein: ${f.protein.current} / ${f.protein.target} g (${f.protein.percentage}%)`,
        percentage: f.protein.percentage,
        textClass: 'text-rose-400',
        barClass: 'bg-rose-500',
        barFullClass: 'bg-gradient-to-r from-rose-500 to-pink-400',
      },
      {
        key: 'fat',
        shortLabel: '🥑 Fat',
        title: `Fat: ${f.fat.current} / ${f.fat.target} g (${f.fat.percentage}%)`,
        percentage: f.fat.percentage,
        textClass: 'text-yellow-400',
        barClass: 'bg-yellow-500',
        barFullClass: 'bg-gradient-to-r from-yellow-500 to-amber-400',
      },
      {
        key: 'sodium',
        shortLabel: '🧂 Salt',
        title: `Sodium: ${f.sodium.current} / ${f.sodium.target} mg (${f.sodium.percentage}%)`,
        percentage: f.sodium.percentage,
        textClass: 'text-cyan-400',
        barClass: 'bg-cyan-500',
        barFullClass: 'bg-gradient-to-r from-cyan-500 to-blue-400',
      },
      {
        key: 'fluids',
        shortLabel: '💧 H₂O',
        title: `Hydration: ${(f.fluids.current / 1000).toFixed(1)} / ${(f.fluids.target / 1000).toFixed(1)} L (${f.fluids.percentage}%)`,
        percentage: f.fluids.percentage,
        textClass: 'text-blue-400',
        barClass: 'bg-blue-500',
        barFullClass: 'bg-gradient-to-r from-blue-500 to-indigo-400',
      },
    ];
  }
}
