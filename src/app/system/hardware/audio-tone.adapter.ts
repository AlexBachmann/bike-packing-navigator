import { Injectable, OnDestroy } from '@angular/core';

/**
 * Pure Web Audio API oscillator/gain tone generator.
 * Contains zero domain alert/hysteresis logic.
 */
@Injectable({
  providedIn: 'root'
})
export class AudioToneAdapter implements OnDestroy {
  static readonly DEFAULT_FREQUENCY_HZ = 880;
  static readonly DEFAULT_DURATION_SECONDS = 0.2;

  private audioCtx: AudioContext | null = null;

  /**
   * Plays a sine tone with an exponential attack/decay envelope to avoid clicks.
   * `volume` scales peak gain between 0 and 1 (default 1.0 -> 0.25 peak amplitude).
   */
  async playTone(
    frequency = AudioToneAdapter.DEFAULT_FREQUENCY_HZ,
    duration = AudioToneAdapter.DEFAULT_DURATION_SECONDS,
    volume = 1.0
  ): Promise<void> {
    const safeVolume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1.0;
    if (safeVolume <= 0) {
      return;
    }

    const ctx = this.getOrCreateAudioContext();
    if (!ctx) {
      return;
    }

    try {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      if (ctx.state !== 'running') {
        return;
      }

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, now);

      const attack = 0.02;
      const decay = Math.max(0.02, duration - attack);
      const peakGain = Math.max(0.0002, 0.25 * safeVolume);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + attack + decay);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + duration);

      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore cleanup errors
        }
      };
    } catch {
      // Graceful fallback: audio hardware error or autoplay policy
    }
  }

  /**
   * Alias for `playTone` matching higher-level callers.
   */
  async generateTone(
    frequency = AudioToneAdapter.DEFAULT_FREQUENCY_HZ,
    duration = AudioToneAdapter.DEFAULT_DURATION_SECONDS,
    volume = 1.0
  ): Promise<void> {
    return this.playTone(frequency, duration, volume);
  }

  /**
   * Testing hook: injects a mock AudioContext or clears the current instance.
   */
  setAudioContextForTesting(ctx: AudioContext | null): void {
    this.audioCtx = ctx;
  }

  private getOrCreateAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxClass) {
        return null;
      }
      try {
        this.audioCtx = new AudioCtxClass();
      } catch {
        return null;
      }
    }
    return this.audioCtx;
  }

  ngOnDestroy(): void {
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      try {
        this.audioCtx.close().catch(() => {});
      } catch {
        // Ignore close errors
      }
    }
    this.audioCtx = null;
  }
}
