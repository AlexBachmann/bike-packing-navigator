import { Injectable, computed, inject, signal } from '@angular/core';
import { AudioToneAdapter } from '../../system/hardware/audio-tone.adapter';

@Injectable({
  providedIn: 'root',
})
export class AudioAlertService {
  static readonly OFF_COURSE_THRESHOLD_METERS = 35;
  static readonly HYSTERESIS_RESET_THRESHOLD_METERS = 25;
  static readonly DEFAULT_FREQUENCY_HZ = AudioToneAdapter.DEFAULT_FREQUENCY_HZ;
  static readonly DEFAULT_DURATION_SECONDS = AudioToneAdapter.DEFAULT_DURATION_SECONDS;

  private readonly toneAdapter = inject(AudioToneAdapter);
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
    await this.toneAdapter.playTone(frequency, duration);
  }

  setAudioContextForTesting(ctx: AudioContext | null): void {
    this.toneAdapter.setAudioContextForTesting(ctx);
  }
}
