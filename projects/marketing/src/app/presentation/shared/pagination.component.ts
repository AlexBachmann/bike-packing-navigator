import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

@Component({
  selector: 'app-pagination',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (totalItems() > 0) {
      <div
        class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 border-t border-slate-800/80"
        role="navigation"
        [attr.aria-label]="ariaLabel()"
      >
        <div class="text-xs font-mono text-slate-400">
          Showing
          <span class="text-slate-100 font-semibold">{{ startItem() }}–{{ endItem() }}</span>
          of
          <span class="text-slate-100 font-semibold">{{ totalItems() }}</span>
        </div>

        @if (totalPages() > 1) {
          <div class="flex items-center justify-between sm:justify-end gap-1.5">
            <button
              type="button"
              (click)="goTo(currentPage() - 1)"
              [disabled]="currentPage() <= 1"
              class="min-h-[44px] px-3.5 rounded-xl border border-slate-700/80 bg-slate-900/90 text-xs font-mono text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              ← Prev
            </button>

            <span class="sm:hidden text-xs font-mono text-slate-300 px-2">
              {{ currentPage() }} / {{ totalPages() }}
            </span>

            <div class="hidden sm:flex items-center gap-1">
              @for (p of visiblePages(); track $index) {
                @if (p === 'ellipsis') {
                  <span class="px-1.5 text-xs font-mono text-slate-500">…</span>
                } @else {
                  <button
                    type="button"
                    (click)="goTo(p)"
                    [attr.aria-current]="p === currentPage() ? 'page' : null"
                    class="min-h-[40px] min-w-[40px] px-2.5 rounded-xl text-xs font-mono transition-colors cursor-pointer"
                    [class]="
                      p === currentPage()
                        ? 'bg-emerald-500 text-slate-950 font-bold shadow-sm shadow-emerald-500/20'
                        : 'border border-slate-800 bg-slate-900/80 text-slate-300 hover:border-slate-600 hover:text-white'
                    "
                  >
                    {{ p }}
                  </button>
                }
              }
            </div>

            <button
              type="button"
              (click)="goTo(currentPage() + 1)"
              [disabled]="currentPage() >= totalPages()"
              class="min-h-[44px] px-3.5 rounded-xl border border-slate-700/80 bg-slate-900/90 text-xs font-mono text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              Next →
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class PaginationComponent {
  readonly currentPage = input.required<number>();
  readonly totalItems = input.required<number>();
  readonly pageSize = input<number>(10);
  readonly ariaLabel = input<string>('Pagination');
  readonly pageChange = output<number>();

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalItems() / Math.max(1, this.pageSize()))),
  );

  readonly startItem = computed(() =>
    this.totalItems() === 0 ? 0 : (this.currentPage() - 1) * this.pageSize() + 1,
  );

  readonly endItem = computed(() =>
    Math.min(this.totalItems(), this.currentPage() * this.pageSize()),
  );

  readonly visiblePages = computed<readonly (number | 'ellipsis')[]>(() => {
    const total = this.totalPages();
    const cur = this.currentPage();
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const items: (number | 'ellipsis')[] = [1];
    if (cur > 3) {
      items.push('ellipsis');
    }
    const start = Math.max(2, cur - 1);
    const end = Math.min(total - 1, cur + 1);
    for (let i = start; i <= end; i++) {
      items.push(i);
    }
    if (cur < total - 2) {
      items.push('ellipsis');
    }
    items.push(total);
    return items;
  });

  goTo(page: number): void {
    const clamped = Math.max(1, Math.min(this.totalPages(), page));
    if (clamped !== this.currentPage()) {
      this.pageChange.emit(clamped);
    }
  }
}
