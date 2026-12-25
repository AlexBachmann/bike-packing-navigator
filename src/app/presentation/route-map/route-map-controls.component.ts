import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouteColorMode } from '../../data/models/ride-cockpit.model';

@Component({
  selector: 'app-route-map-controls',
  standalone: true,
  template: `
    <div class="absolute bottom-3 right-2.5 z-20 flex flex-col gap-1.5">
      <button
        type="button"
        (click)="centerOnRider.emit()"
        title="Center map on current rider location"
        aria-label="Center map on current rider location"
        class="w-9 h-9 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-emerald-400 border border-slate-700/80 shadow-lg backdrop-blur-md flex items-center justify-center text-base cursor-pointer transition active:scale-95"
      >
        <span aria-hidden="true">🎯</span>
      </button>

      <button
        type="button"
        (click)="fitFullRoute.emit()"
        [title]="'Zoom out to show entire ' + (totalDistanceKm() ? totalDistanceKm()!.toLocaleString() : 'route') + ' km route'"
        [attr.aria-label]="'Zoom out to show entire ' + (totalDistanceKm() ? totalDistanceKm()!.toLocaleString() : 'route') + ' km route'"
        class="w-9 h-9 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-200 border border-slate-700/80 shadow-lg backdrop-blur-md flex items-center justify-center text-sm cursor-pointer transition active:scale-95"
      >
        <span aria-hidden="true">📍</span>
      </button>

      <button
        type="button"
        (click)="toggleMapStyle.emit()"
        [title]="mapStyle() === 'dark' ? 'Switch to Topographic Contours' : 'Switch to Dark Matter Style'"
        [attr.aria-label]="mapStyle() === 'dark' ? 'Switch to Topographic Contours' : 'Switch to Dark Matter Style'"
        class="w-9 h-9 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-200 border border-slate-700/80 shadow-lg backdrop-blur-md flex items-center justify-center text-sm cursor-pointer transition active:scale-95"
      >
        <span aria-hidden="true">{{ mapStyle() === 'dark' ? '🗺️' : '🌓' }}</span>
      </button>

      <button
        type="button"
        data-testid="toggle-corridor-btn"
        (click)="toggleCorridor.emit()"
        [title]="showCorridor() ? 'Hide 18km offline corridor' : 'Show 18km offline corridor'"
        [attr.aria-label]="showCorridor() ? 'Hide 18km offline corridor' : 'Show 18km offline corridor'"
        class="w-9 h-9 rounded-xl border shadow-lg backdrop-blur-md flex items-center justify-center text-[10px] font-mono font-bold cursor-pointer transition active:scale-95"
        [class]="showCorridor()
          ? 'bg-emerald-600/90 text-white border-emerald-400'
          : 'bg-slate-900/90 hover:bg-slate-800 text-slate-300 border-slate-700/80'"
      >
        18k
      </button>

      <button
        type="button"
        data-testid="route-color-mode-btn"
        (click)="cycleColorMode.emit()"
        [title]="'Route coloring: ' + routeColorMode() + '. Click to cycle Standard / Surface / Grade.'"
        [attr.aria-label]="'Route coloring: ' + routeColorMode()"
        class="w-9 h-9 rounded-xl border shadow-lg backdrop-blur-md flex items-center justify-center text-[9px] font-mono font-bold uppercase cursor-pointer transition active:scale-95"
        [class]="routeColorMode() !== 'standard'
          ? 'bg-amber-600/90 text-white border-amber-400'
          : 'bg-slate-900/90 hover:bg-slate-800 text-slate-300 border-slate-700/80'"
      >
        {{ routeColorMode() === 'standard' ? 'STD' : routeColorMode() === 'surface' ? 'SRF' : 'GRD' }}
      </button>

      <button
        type="button"
        data-testid="export-route-gpx-btn"
        (click)="exportGpx.emit()"
        title="Export active route as GPX"
        aria-label="Export active route as GPX"
        class="w-9 h-9 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-sky-300 border border-slate-700/80 shadow-lg backdrop-blur-md flex items-center justify-center text-[9px] font-mono font-bold cursor-pointer transition active:scale-95"
      >
        GPX
      </button>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents'
  }
})
export class RouteMapControlsComponent {
  readonly mapStyle = input<'dark' | 'topo'>('dark');
  readonly totalDistanceKm = input<number | undefined>(undefined);
  readonly showCorridor = input<boolean>(false);
  readonly routeColorMode = input<RouteColorMode>('standard');

  readonly centerOnRider = output<void>();
  readonly fitFullRoute = output<void>();
  readonly toggleMapStyle = output<void>();
  readonly toggleCorridor = output<void>();
  readonly cycleColorMode = output<void>();
  readonly exportGpx = output<void>();
}
