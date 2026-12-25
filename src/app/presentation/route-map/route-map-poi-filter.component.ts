import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';

interface PoiFilterChip {
  key: string;
  label: string;
  emoji?: string;
  activeClass: string;
}

const POI_FILTER_CHIPS: readonly PoiFilterChip[] = [
  { key: 'all', label: 'All', activeClass: 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold' },
  { key: 'town', label: 'Towns', emoji: '🏘️', activeClass: 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold' },
  { key: 'bike_shop', label: 'Shops', emoji: '🚲', activeClass: 'bg-blue-500 text-white border-blue-400 font-bold' },
  { key: 'campground', label: 'Camp', emoji: '⛺', activeClass: 'bg-teal-500 text-slate-950 border-teal-400 font-bold' },
  { key: 'hotel', label: 'Lodging', emoji: '🏨', activeClass: 'bg-purple-500 text-white border-purple-400 font-bold' },
  { key: 'grocery', label: 'Stores', emoji: '🛒', activeClass: 'bg-amber-500 text-slate-950 border-amber-400 font-bold' },
  { key: 'laundromat', label: 'Laundry', emoji: '🧺', activeClass: 'bg-indigo-500 text-white border-indigo-400 font-bold' },
  { key: 'water', label: 'Water', emoji: '💧', activeClass: 'bg-cyan-500 text-slate-950 border-cyan-400 font-bold' }
];

@Component({
  selector: 'app-route-map-poi-filter',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="absolute top-2.5 left-2.5 right-12 z-20 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
      @for (chip of chips; track chip.key) {
        <button
          type="button"
          (click)="selectFilter(chip.key)"
          class="px-2.5 py-1 rounded-full text-xs font-semibold font-mono shadow-md backdrop-blur-md transition border flex items-center gap-1 cursor-pointer shrink-0"
          [ngClass]="activeFilter() === chip.key
            ? chip.activeClass
            : 'bg-slate-900/90 text-slate-300 border-slate-700 hover:text-white'"
        >
          @if (chip.emoji) {
            <span aria-hidden="true">{{ chip.emoji }}</span>
          }
          <span>{{ chip.label }}</span>
        </button>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents'
  }
})
export class RouteMapPoiFilterComponent {
  readonly chips = POI_FILTER_CHIPS;
  readonly activeFilter = input.required<string>();
  readonly filterChange = output<string>();

  selectFilter(category: string): void {
    this.filterChange.emit(category);
  }
}
