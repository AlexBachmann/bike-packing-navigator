import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { RouteSummary } from '../../data/models/route.model';
import { DistanceUnit } from '../../data/models/settings.model';
import { AppShellViewModel } from '../../features/app-shell/app-shell.viewmodel';

@Component({
  selector: 'app-welcome-screen',
  standalone: true,
  templateUrl: './welcome-screen.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block w-full py-4'
  }
})
export class WelcomeScreenComponent {
  private readonly shellVm = inject(AppShellViewModel);

  readonly routesInput = input<RouteSummary[] | null>(null, { alias: 'routes' });
  readonly unit = input<DistanceUnit>('miles');

  readonly routeSelect = output<string>();

  readonly availableRoutes = computed<RouteSummary[]>(() => {
    const fromInput = this.routesInput();
    if (fromInput && fromInput.length > 0) return fromInput;
    return this.shellVm.manifestService.availableRoutes();
  });

  onSelect(routeId: string): void {
    // Emit only; parent shell coordinates route selection once (prevents double selection).
    this.routeSelect.emit(routeId);
  }

  async onGpxFileSelected(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement | null;
    const file = inputEl?.files?.[0];
    if (!file) return;
    try {
      await this.shellVm.importCustomGpxFile(file);
    } finally {
      if (inputEl) {
        inputEl.value = '';
      }
    }
  }
}
