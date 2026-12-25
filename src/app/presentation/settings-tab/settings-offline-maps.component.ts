import { ChangeDetectionStrategy, Component, HostListener, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouteSummary } from '../../data/models/route.model';
import { MapRendererMode } from '../../data/models/settings.model';

export interface RouteDownloadEvent {
  routeId: string;
  sectionId?: string;
}

export interface OfflineSectionView {
  sectionId: string;
  name: string;
  estimatedSizeLabel: string;
  isCached: boolean;
  isDownloading: boolean;
  downloadProgress: number;
}

export interface OfflineRouteArchiveView {
  routeId: string;
  estimatedSizeLabel: string;
  isCached: boolean;
  isDownloading: boolean;
  downloadProgress: number;
  sections: OfflineSectionView[];
}

@Component({
  selector: 'app-settings-offline-maps',
  standalone: true,
  imports: [CommonModule],
  template: `
    <!-- Offline Maps & Storage Card -->
    <div class="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
      <div class="flex items-center justify-between mb-3">
        <div>
          <h2 class="font-bold text-white text-sm flex items-center gap-1.5">
            <span aria-hidden="true">📦</span>
            <span>Offline Maps & Storage</span>
          </h2>
          <p class="text-[11px] text-slate-400 mt-0.5">
            Download vector corridor PMTiles for 100% offline navigation in remote canyons.
          </p>
        </div>

        <button
          type="button"
          (click)="onOpenWipeConfirm()"
          class="px-2.5 py-1 text-[11px] font-mono font-medium rounded bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-800/50 transition cursor-pointer shrink-0"
          title="Delete all cached vector PMTiles archives"
        >
          Wipe All Archives
        </button>
      </div>

      <!-- Storage Quota Bar -->
      <div class="p-3 bg-slate-950/60 rounded-xl border border-slate-800/80 space-y-2 mb-4">
        <div class="flex items-center justify-between text-xs font-mono">
          <span class="text-slate-400">Total Offline Storage</span>
          <span class="text-emerald-400 font-bold">
            {{ totalUsedLabel() }}
            @if (quotaBytes() > 0) {
              <span class="text-slate-500 font-normal">/ {{ quotaLabel() }}</span>
            }
          </span>
        </div>
        <div class="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
          <div
            class="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
            [style.width.%]="storageUsagePercent() > 0 ? storageUsagePercent() : (totalUsedBytes() > 0 ? 3 : 0)"
          ></div>
        </div>
        <p class="text-[10px] text-slate-500">
          Vector archives are saved in browser IndexedDB storage and persist across sessions.
        </p>
      </div>

      <!-- Map Renderer Engine Selector -->
      <div class="mb-4 space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="text-slate-300 font-medium flex items-center gap-1.5">
            <span aria-hidden="true">🗺️</span>
            <span>Map Rendering Engine</span>
          </span>
          <span class="text-[10px] text-emerald-400 font-mono">Instant Switch</span>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            (click)="onSetMapRenderer('auto')"
            class="p-2.5 rounded-lg border text-left cursor-pointer transition"
            [ngClass]="mapRenderer() === 'auto'
              ? 'bg-emerald-500/10 border-emerald-500/50 text-emerald-300 shadow-sm'
              : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'"
          >
            <div class="flex items-center justify-between">
              <span class="font-bold text-xs flex items-center gap-1.5">⚡ Auto-detect Vector</span>
              @if (mapRenderer() === 'auto') {
                <span class="text-[10px] text-emerald-400 font-mono font-bold bg-emerald-500/20 px-1.5 py-0.5 rounded">RECOMMENDED</span>
              }
            </div>
            <p class="text-[10px] text-slate-400 mt-1">
              Auto uses crisp vector tiles when downloaded or available; seamlessly falls back to online raster.
            </p>
          </button>

          <button
            type="button"
            (click)="onSetMapRenderer('raster')"
            class="p-2.5 rounded-lg border text-left cursor-pointer transition"
            [ngClass]="mapRenderer() === 'raster'
              ? 'bg-cyan-500/10 border-cyan-500/50 text-cyan-300 shadow-sm'
              : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'"
          >
            <div class="flex items-center justify-between">
              <span class="font-bold text-xs flex items-center gap-1.5">🌐 Force Raster</span>
              @if (mapRenderer() === 'raster') {
                <span class="text-[10px] text-cyan-400 font-mono font-bold bg-cyan-500/20 px-1.5 py-0.5 rounded">ACTIVE</span>
              }
            </div>
            <p class="text-[10px] text-slate-400 mt-1">
              Always uses lightweight raster tiles. Saves storage and avoids vector overhead on older devices.
            </p>
          </button>
        </div>
      </div>

      <!-- Per-Route Storage Breakdown List -->
      <div class="space-y-2">
        <div class="text-xs font-semibold text-slate-300 mb-1 flex items-center gap-1.5">
          <span aria-hidden="true">📂</span>
          <span>Route Corridor Archives</span>
        </div>

        @if (routes().length === 0) {
          <p class="text-xs text-slate-500 italic p-3 bg-slate-950/40 rounded-lg border border-slate-800">
            No routes loaded in manifest.
          </p>
        } @else {
          <div class="space-y-2">
            @for (route of routes(); track route.id) {
              @let status = archiveViews()[route.id];
              <div class="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0 flex-1">
                    <span class="w-6 h-6 rounded bg-slate-800 text-emerald-400 text-xs font-mono font-bold flex items-center justify-center shrink-0">
                      {{ route.badge || 'RT' }}
                    </span>
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-bold text-white truncate">{{ route.name }}</div>
                      <div class="text-[10px] text-slate-400 font-mono">
                        Est. {{ status?.estimatedSizeLabel ?? '—' }}
                        @if (status?.isCached) {
                          <span class="text-emerald-400 font-semibold ml-1.5">● Cached</span>
                        } @else {
                          <span class="text-slate-500 ml-1.5">○ Not Cached</span>
                        }
                      </div>
                    </div>
                  </div>

                  <!-- Route Actions -->
                  <div class="flex items-center gap-1.5 shrink-0">
                    @if (status && status.sections.length > 0) {
                      <button
                        type="button"
                        (click)="onToggleRouteSections(route.id)"
                        class="px-2 py-1 text-[10px] font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition cursor-pointer"
                      >
                        Sections ({{ status.sections.length }}) {{ isRouteExpanded(route.id) ? '▴' : '▾' }}
                      </button>
                    }

                    @if (status?.isDownloading) {
                      <span class="px-2 py-1 text-[10px] font-mono rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 animate-pulse">
                        {{ status?.downloadProgress ?? 0 }}%
                      </span>
                    } @else if (status?.isCached) {
                      <button
                        type="button"
                        (click)="onDownloadRoute(route.id)"
                        class="px-2 py-1 text-[10px] font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition cursor-pointer"
                        title="Re-download full archive"
                      >
                        Re-download
                      </button>
                      <button
                        type="button"
                        (click)="onDeleteRoute(route.id)"
                        class="px-2 py-1 text-[10px] font-mono rounded bg-rose-950/40 hover:bg-rose-900/60 text-rose-400 hover:text-rose-300 border border-rose-800/50 transition cursor-pointer"
                        title="Delete archive from storage"
                      >
                        Delete
                      </button>
                    } @else {
                      <button
                        type="button"
                        (click)="onDownloadRoute(route.id)"
                        class="px-2.5 py-1 text-[10px] font-mono font-medium rounded bg-emerald-600 hover:bg-emerald-500 text-white transition cursor-pointer"
                      >
                        ⬇ Download
                      </button>
                    }
                  </div>
                </div>

                <!-- Multi-section Expansion Panel -->
                @if (status && status.sections.length > 0 && isRouteExpanded(route.id)) {
                  <div class="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5 pl-3">
                    <div class="text-[10px] uppercase font-mono text-slate-500 font-bold mb-1">
                      Route Sections (Modular Download)
                    </div>
                    @for (sec of status.sections; track sec.sectionId) {
                      <div class="flex items-center justify-between gap-2 p-1.5 bg-slate-900/60 rounded-lg border border-slate-800/60 text-xs">
                        <div class="min-w-0 flex-1">
                          <div class="text-[11px] font-medium text-slate-200 truncate">{{ sec.name }}</div>
                          <div class="text-[9px] font-mono text-slate-400">
                            Est. {{ sec.estimatedSizeLabel }}
                            @if (sec.isCached) {
                              <span class="text-emerald-400 ml-1">✓ Cached</span>
                            } @else {
                              <span class="text-slate-500 ml-1">○ Online Only</span>
                            }
                          </div>
                        </div>

                        <div class="flex items-center gap-1 shrink-0">
                          @if (sec.isDownloading) {
                            <span class="px-1.5 py-0.5 text-[9px] font-mono rounded bg-sky-500/20 text-sky-300">
                              {{ sec.downloadProgress }}%
                            </span>
                          } @else if (sec.isCached) {
                            <button
                              type="button"
                              (click)="onDeleteRoute(route.id, sec.sectionId)"
                              class="px-1.5 py-0.5 text-[9px] font-mono rounded bg-rose-950/40 hover:bg-rose-900/60 text-rose-400 border border-rose-800/40 transition cursor-pointer"
                              title="Delete section archive"
                            >
                              Delete
                            </button>
                          } @else {
                            <button
                              type="button"
                              (click)="onDownloadRoute(route.id, sec.sectionId)"
                              class="px-2 py-0.5 text-[9px] font-mono font-medium rounded bg-emerald-700 hover:bg-emerald-600 text-white transition cursor-pointer"
                            >
                              ⬇ Download
                            </button>
                          }
                        </div>
                      </div>
                    }
                  </div>
                }
              </div>
            }
          </div>
        }
      </div>
    </div>

    <!-- Wipe Offline Archives Confirmation Modal -->
    @if (showWipeConfirm()) {
      <div
        class="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wipe-archives-modal-title"
        (click)="onCancelWipeConfirm()"
      >
        <div
          class="bg-slate-900 border border-rose-500/40 rounded-2xl max-w-sm w-full p-5 shadow-2xl shadow-black/90 flex flex-col gap-3"
          (click)="$event.stopPropagation()"
        >
          <div class="flex items-center gap-2.5 text-rose-400">
            <span class="text-2xl leading-none" aria-hidden="true">🗑️</span>
            <h3 id="wipe-archives-modal-title" class="font-bold text-white text-base">Wipe Offline Map Archives?</h3>
          </div>
          <p class="text-xs text-slate-300 leading-relaxed">
            This will permanently delete all downloaded PMTiles vector files from your device storage. You will need an internet connection to re-download them.
          </p>
          <div class="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800 mt-1">
            <button
              type="button"
              (click)="onCancelWipeConfirm()"
              class="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="onConfirmWipeAllArchives()"
              class="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition shadow-lg shadow-rose-950 cursor-pointer"
            >
              Yes, Wipe Archives
            </button>
          </div>
        </div>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block'
  }
})
export class SettingsOfflineMapsComponent {
  readonly totalUsedBytes = input<number>(0);
  readonly totalUsedLabel = input<string>('0 B');
  readonly quotaBytes = input<number>(0);
  readonly quotaLabel = input<string>('0 B');
  readonly storageUsagePercent = input<number>(0);
  readonly mapRenderer = input<MapRendererMode>('auto');
  readonly routes = input<RouteSummary[]>([]);
  readonly archiveViews = input<Record<string, OfflineRouteArchiveView>>({});
  readonly expandedRoutes = input<Set<string>>(new Set());
  readonly showWipeConfirm = input<boolean>(false);

  readonly setMapRenderer = output<MapRendererMode>();
  readonly openWipeConfirm = output<void>();
  readonly cancelWipeConfirm = output<void>();
  readonly confirmWipeAllArchives = output<void>();
  readonly toggleRouteSections = output<string>();
  readonly downloadRoute = output<RouteDownloadEvent>();
  readonly deleteRoute = output<RouteDownloadEvent>();

  @HostListener('window:keydown.escape')
  handleEscape(): void {
    if (this.showWipeConfirm()) {
      this.onCancelWipeConfirm();
    }
  }

  isRouteExpanded(routeId: string): boolean {
    return this.expandedRoutes().has(routeId);
  }

  onSetMapRenderer(mode: MapRendererMode): void {
    // Emit only; SettingsTabComponent -> SettingsViewModel updates once.
    this.setMapRenderer.emit(mode);
  }

  onOpenWipeConfirm(): void {
    this.openWipeConfirm.emit();
  }

  onCancelWipeConfirm(): void {
    this.cancelWipeConfirm.emit();
  }

  onConfirmWipeAllArchives(): void {
    this.confirmWipeAllArchives.emit();
  }

  onToggleRouteSections(routeId: string): void {
    this.toggleRouteSections.emit(routeId);
  }

  onDownloadRoute(routeId: string, sectionId?: string): void {
    this.downloadRoute.emit({ routeId, sectionId });
  }

  onDeleteRoute(routeId: string, sectionId?: string): void {
    this.deleteRoute.emit({ routeId, sectionId });
  }
}
