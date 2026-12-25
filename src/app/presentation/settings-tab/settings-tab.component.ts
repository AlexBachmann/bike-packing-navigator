import { ChangeDetectionStrategy, Component, HostListener, OnInit, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SettingsViewModel } from '../../features/settings/settings.viewmodel';
import { SettingsRiderRigComponent } from './settings-rider-rig.component';
import { SettingsPaceEtaComponent } from './settings-pace-eta.component';
import {
  OfflineRouteArchiveView,
  SettingsOfflineMapsComponent
} from './settings-offline-maps.component';
import { PwaInstallModalComponent } from '../shared/pwa-install-modal.component';

@Component({
  selector: 'app-settings-tab',
  standalone: true,
  imports: [
    CommonModule,
    SettingsRiderRigComponent,
    SettingsPaceEtaComponent,
    SettingsOfflineMapsComponent,
    PwaInstallModalComponent
  ],
  providers: [SettingsViewModel],
  templateUrl: './settings-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block'
  }
})
export class SettingsTabComponent implements OnInit {
  readonly vm = inject(SettingsViewModel);

  readonly totalUsedLabel = computed(() => this.vm.formatBytes(this.vm.totalUsedBytes()));
  readonly quotaLabel = computed(() => this.vm.formatBytes(this.vm.quotaBytes()));

  readonly archiveViews = computed<Record<string, OfflineRouteArchiveView>>(() => {
    const map: Record<string, OfflineRouteArchiveView> = {};
    for (const route of this.vm.routes()) {
      const sections = this.vm.hasSections(route.id)
        ? this.vm.getSections(route.id).map((sec) => ({
            sectionId: sec.sectionId,
            name: sec.name,
            estimatedSizeLabel: this.vm.formatBytes(sec.estimatedSizeBytes),
            isCached: this.vm.isRouteCached(route.id, sec.sectionId),
            isDownloading: this.vm.isDownloading(route.id, sec.sectionId),
            downloadProgress: this.vm.getDownloadProgress(route.id, sec.sectionId)
          }))
        : [];

      map[route.id] = {
        routeId: route.id,
        estimatedSizeLabel: this.vm.getEstimatedSize(route.id),
        isCached: this.vm.isRouteCached(route.id),
        isDownloading: this.vm.isDownloading(route.id),
        downloadProgress: this.vm.getDownloadProgress(route.id),
        sections
      };
    }
    return map;
  });

  async ngOnInit(): Promise<void> {
    await this.vm.refreshStorageStats();
  }

  @HostListener('window:keydown.escape')
  handleEscape(): void {
    if (this.vm.showClearConfirm()) {
      this.vm.cancelClearConfirm();
    }
  }

  onAudioVolumeInput(event: Event): void {
    const raw = (event.target as HTMLInputElement | null)?.value;
    const num = Number(raw);
    if (Number.isFinite(num)) {
      this.vm.settings.setAudioVolume(num / 100);
    }
  }

  async onBackupFileSelected(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement | null;
    const file = inputEl?.files?.[0];
    if (!file) return;
    try {
      await this.vm.importBackupJsonFile(file);
    } finally {
      if (inputEl) inputEl.value = '';
    }
  }

  async onGpxFileSelected(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement | null;
    const file = inputEl?.files?.[0];
    if (!file) return;
    try {
      await this.vm.importCustomGpxFile(file);
    } finally {
      if (inputEl) inputEl.value = '';
    }
  }
}
