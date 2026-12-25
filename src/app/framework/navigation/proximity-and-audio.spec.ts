import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { AudioToneAdapter } from '../../system/hardware/audio-tone.adapter';
import { SettingsService } from '../settings/settings.service';
import { AudioAlertService } from './audio-alert.service';
import { ProximityAlertService } from './proximity-alert.service';

describe('Framework AudioAlertService & ProximityAlertService', () => {
  it('should delegate audio playback to AudioToneAdapter with hysteresis latch', async () => {
    const playTone = vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        AudioAlertService,
        {
          provide: AudioToneAdapter,
          useValue: { playTone, setAudioContextForTesting: vi.fn() },
        },
      ],
    });
    const audio = TestBed.inject(AudioAlertService);

    expect(await audio.processDistance(40)).toBe(true);
    expect(playTone).toHaveBeenCalledTimes(1);
    expect(await audio.processDistance(45)).toBe(false);
    expect(playTone).toHaveBeenCalledTimes(1);
    expect(await audio.processDistance(30)).toBe(false); // deadband
    expect(audio.hasAlerted()).toBe(true);
    expect(await audio.processDistance(20)).toBe(false); // reset
    expect(audio.hasAlerted()).toBe(false);
  });

  it('should respect audioMuted, audioVolume, turn chime, and proximity chime toggles', async () => {
    const playTone = vi.fn().mockResolvedValue(undefined);
    const audioMuted = signal(false);
    const audioVolume = signal(0.6);
    const audioTurnChimesEnabled = signal(true);
    const audioProximityChimesEnabled = signal(true);

    TestBed.configureTestingModule({
      providers: [
        AudioAlertService,
        {
          provide: AudioToneAdapter,
          useValue: { playTone, setAudioContextForTesting: vi.fn() },
        },
        {
          provide: SettingsService,
          useValue: {
            audioMuted,
            audioVolume,
            audioTurnChimesEnabled,
            audioProximityChimesEnabled,
          },
        },
      ],
    });
    const audio = TestBed.inject(AudioAlertService);

    await audio.playTurnChime('sharp-left');
    expect(playTone).toHaveBeenCalledWith(523, 0.16, 0.6);

    await audio.playProximityChime('water');
    expect(playTone).toHaveBeenCalledWith(659, 0.18, 0.6);

    await audio.playNightfallChime();
    expect(playTone).toHaveBeenCalledWith(440, 0.25, 0.6);

    audioTurnChimesEnabled.set(false);
    audioProximityChimesEnabled.set(false);
    playTone.mockClear();

    await audio.playTurnChime('right');
    await audio.playProximityChime('campground');
    expect(playTone).not.toHaveBeenCalled();

    // Global mute blocks nightfall chime too
    audioMuted.set(true);
    audioTurnChimesEnabled.set(true);
    await audio.playTurnChime('left');
    await audio.playNightfallChime();
    expect(playTone).not.toHaveBeenCalled();
  });

  it('should suppress proximity alerts within first 50m and return water alerts ahead with waterSafetyBadge', () => {
    TestBed.configureTestingModule({ providers: [ProximityAlertService] });
    const prox = TestBed.inject(ProximityAlertService);
    const places = [
      {
        id: 'w1',
        name: 'Spring',
        category: 'water',
        type: 'spring',
        route_mile: 1.0,
        treatment_required: true,
        location: { lat: 45, lon: -110 },
      } as any,
      {
        id: 'w2',
        name: 'Seasonal Creek',
        category: 'water',
        type: 'stream',
        route_mile: 2.0,
        reliability: 'seasonal',
        location: { lat: 45.02, lon: -110 },
      } as any,
    ];

    expect(prox.computeAlerts(0.01, places, 'km')).toEqual([]);
    const alerts = prox.computeAlerts(0.7, places, 'km');
    expect(alerts.length).toBe(1);
    expect(alerts[0].id).toBe('w1');
    expect(alerts[0].displayText).toContain('next in');
    expect(alerts[0].waterSafetyBadge).toBe('Filter/Boil');

    const seasonalAlerts = prox.computeAlerts(1.7, places, 'km');
    expect(seasonalAlerts.length).toBe(1);
    expect(seasonalAlerts[0].id).toBe('w2');
    expect(seasonalAlerts[0].waterSafetyBadge).toBe('Seasonal');
  });
});
