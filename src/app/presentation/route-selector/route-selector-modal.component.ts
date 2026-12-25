import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  effect,
  inject,
  input,
  output,
  viewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouteSummary } from '../../data/models/route.model';
import { DistanceUnit } from '../../data/models/settings.model';
import { RouteSelectorViewModel } from '../../features/route-selector/route-selector.viewmodel';

@Component({
  selector: 'app-route-selector-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  providers: [RouteSelectorViewModel],
  templateUrl: './route-selector-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block w-full text-left'
  }
})
export class RouteSelectorModalComponent implements OnInit, OnDestroy {
  readonly vm = inject(RouteSelectorViewModel);

  readonly searchInputRef = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  readonly gpxInputRef = viewChild<ElementRef<HTMLInputElement>>('gpxFileInput');

  readonly activeRouteId = input<string | null | undefined>(undefined);
  readonly availableRoutes = input<RouteSummary[] | null>(null);
  readonly unit = input<DistanceUnit>('miles');

  readonly routeSelect = output<string>();
  readonly close = output<void>();

  private focusTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      this.vm.overrideRoutes.set(this.availableRoutes());
    });
    effect(() => {
      this.vm.overrideActiveRouteId.set(this.activeRouteId());
    });
  }

  ngOnInit(): void {
    this.focusTimer = setTimeout(() => {
      this.focusTimer = null;
      this.searchInputRef()?.nativeElement?.focus();
    }, 50);
  }

  ngOnDestroy(): void {
    if (this.focusTimer !== null) {
      clearTimeout(this.focusTimer);
      this.focusTimer = null;
    }
  }

  clearSearch(): void {
    this.vm.clearSearch();
    this.searchInputRef()?.nativeElement?.focus();
  }

  async onDownloadVector(event: Event, routeId: string): Promise<void> {
    event.stopPropagation();
    event.preventDefault();
    await this.vm.downloadVector(routeId);
  }

  async onDeleteCustomRoute(event: Event, routeId: string): Promise<void> {
    event.stopPropagation();
    event.preventDefault();
    await this.vm.deleteCustomRoute(routeId);
  }

  triggerImportGpx(): void {
    this.gpxInputRef()?.nativeElement?.click();
  }

  async onGpxFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;
    await this.vm.importGpxFile(file);
    if (input) {
      input.value = '';
    }
  }

  onCardKeydown(routeId: string, event: Event): void {
    // Ignore key events originating from inner interactive controls (e.g. Download button)
    const target = event.target as HTMLElement | null;
    if (target && target !== event.currentTarget && target.closest('button, a, input, select, textarea')) {
      return;
    }
    event.preventDefault();
    this.onSelect(routeId);
  }

  onSelect(routeId: string): void {
    this.routeSelect.emit(routeId);
  }

  onClose(): void {
    this.close.emit();
  }

  @HostListener('window:keydown.escape')
  handleEscape(): void {
    this.onClose();
  }
}
