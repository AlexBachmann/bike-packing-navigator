import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AudioToneAdapter } from '../../system/hardware/audio-tone.adapter';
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

  it('should suppress proximity alerts within first 50m and return water alerts ahead', () => {
    TestBed.configureTestingModule({ providers: [ProximityAlertService] });
    const prox = TestBed.inject(ProximityAlertService);
    const places = [
      {
        id: 'w1',
        name: 'Spring',
        category: 'water',
        type: 'spring',
        route_mile: 1.0,
        location: { lat: 45, lon: -110 },
      } as any,
      {
        id: 'w2',
        name: 'River',
        category: 'water',
        type: 'stream',
        route_mile: 11.0,
        location: { lat: 45.1, lon: -110 },
      } as any,
    ];

    expect(prox.computeAlerts(0.01, places, 'km')).toEqual([]);
    const alerts = prox.computeAlerts(0.7, places, 'km');
    expect(alerts.length).toBe(1);
    expect(alerts[0].id).toBe('w1');
    expect(alerts[0].displayText).toContain('next in');
  });
});
