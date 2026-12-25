import { Injectable, computed, inject, signal } from '@angular/core';
import { TurnDirection } from '../../data/models/ride-cockpit.model';
import { AudioToneAdapter } from '../../system/hardware/audio-tone.adapter';
import { SettingsService } from '../settings/settings.service';

@Injectable({
  providedIn: 'root',
})
export class AudioAlertService {
  static readonly OFF_COURSE_THRESHOLD_METERS = 35;
  static readonly HYSTERESIS_RESET_THRESHOLD_METERS = 25;
  static readonly DEFAULT_FREQUENCY_HZ = AudioToneAdapter.DEFAULT_FREQUENCY_HZ;
  static readonly DEFAULT_DURATION_SECONDS = AudioToneAdapter.DEFAULT_DURATION_SECONDS;

  private readonly toneAdapter = inject(AudioToneAdapter);
  private readonly settings = inject(SettingsService, { optional: true });
  private readonly _hasAlerted = signal<boolean>(false);
  readonly isAlerted = computed(() => this._hasAlerted());

  async processDistance(deviationMeters: number): Promise<boolean> {
    if (deviationMeters > AudioAlertService.OFF_COURSE_THRESHOLD_METERS) {
      if (!this._hasAlerted()) {
        await this.playOffCourseBeep();
        return true;
      }
    } else if (deviationMeters <= AudioAlertService.HYSTERESIS_RESET_THRESHOLD_METERS) {
      this.resetOffCourseLatch();
    }
    return false;
  }

  async playOffCourseBeep(): Promise<void> {
    if (this._hasAlerted()) {
      return;
    }
    this._hasAlerted.set(true);
    await this.generateTone(
      AudioAlertService.DEFAULT_FREQUENCY_HZ,
      AudioAlertService.DEFAULT_DURATION_SECONDS,
    );
  }

  async playTurnChime(direction: TurnDirection): Promise<void> {
    if (this.isMuted() || !this.areTurnChimesEnabled()) {
      return;
    }
    const isLeft = direction.includes('left');
    const isSharp = direction.includes('sharp');
    const freq = isSharp ? (isLeft ? 523 : 1046) : isLeft ? 587 : 784;
    await this.generateTone(freq, 0.16);
  }

  async playProximityChime(category: string): Promise<void> {
    if (this.isMuted() || !this.areProximityChimesEnabled()) {
      return;
    }
    const norm = (category || '').toLowerCase();
    const freq = norm === 'water' ? 659 : norm === 'campground' ? 494 : 698;
    await this.generateTone(freq, 0.18);
  }

  async playNightfallChime(): Promise<void> {
    if (this.isMuted()) {
      return;
    }
    await this.generateTone(440, 0.25);
  }

  resetOffCourseLatch(): void {
    this._hasAlerted.set(false);
  }

  hasAlerted(): boolean {
    return this._hasAlerted();
  }

  async generateTone(
    frequency = AudioAlertService.DEFAULT_FREQUENCY_HZ,
    duration = AudioAlertService.DEFAULT_DURATION_SECONDS,
  ): Promise<void> {
    if (this.isMuted()) {
      return;
    }
    await this.toneAdapter.playTone(frequency, duration, this.getVolume());
  }

  setAudioContextForTesting(ctx: AudioContext | null): void {
    this.toneAdapter.setAudioContextForTesting(ctx);
  }

  private isMuted(): boolean {
    return typeof this.settings?.audioMuted === 'function' ? this.settings.audioMuted() : false;
  }

  private getVolume(): number {
    const raw =
      typeof this.settings?.audioVolume === 'function' ? this.settings.audioVolume() : 1.0;
    return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 1.0;
  }

  private areTurnChimesEnabled(): boolean {
    return typeof this.settings?.audioTurnChimesEnabled === 'function'
      ? this.settings.audioTurnChimesEnabled()
      : true;
  }

  private areProximityChimesEnabled(): boolean {
    return typeof this.settings?.audioProximityChimesEnabled === 'function'
      ? this.settings.audioProximityChimesEnabled()
      : true;
  }
}
