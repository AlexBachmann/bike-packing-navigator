import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DeadReckoningService } from './dead-reckoning.service';
import { GpsSimulatorService } from './gps-simulator.service';

describe('Framework GpsSimulatorService', () => {
  let sim: GpsSimulatorService;
  let drMock: {
    updateGpsFix: ReturnType<typeof vi.fn>;
    updateSpeed: ReturnType<typeof vi.fn>;
    reset: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  };

  const track: [number, number, number, number, number][] = [
    [45.0, -110.0, 1000, 0.0, 0.0],
    [45.1, -110.0, 1000, 11.12, 6.91],
    [45.2, -110.0, 1000, 22.24, 13.82],
  ];

  beforeEach(() => {
    drMock = {
      updateGpsFix: vi.fn(),
      updateSpeed: vi.fn(),
      reset: vi.fn(),
      stop: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        GpsSimulatorService,
        { provide: DeadReckoningService, useValue: drMock },
      ],
    });
    sim = TestBed.inject(GpsSimulatorService);
    sim.setTrackPoints(track);
  });

  afterEach(() => {
    sim.stop();
  });

  it('should update deadReckoning immediately when setSpeed is called while running', () => {
    sim.start(15, track, 60000);
    drMock.updateSpeed.mockClear();

    sim.setSpeed(28);
    expect(sim.speedKph()).toBe(28);
    expect(drMock.updateSpeed).toHaveBeenCalledWith(28);
  });

  it('should reset deadReckoning to route end when seek hits or exceeds end of route', () => {
    sim.start(15, track, 60000);
    drMock.reset.mockClear();

    sim.seek(999);
    expect(sim.running()).toBe(false);
    expect(sim.simulatedMile()).toBeCloseTo(13.82, 2);
    expect(drMock.reset).toHaveBeenCalledWith(
      13.82,
      [45.2, -110.0],
      expect.any(Number),
    );
  });

  it('should preserve backward simulation (negative speed)', () => {
    sim.seek(5);
    sim.start(-20, track, 60000);
    sim.tick(36);
    expect(sim.simulatedMile()).toBeLessThan(5);
    expect(sim.running()).toBe(true);
  });

  it('switches between Speed and Power mode and scales speed realistically by gradient', () => {
    // Track: flat 0..6.91 mi (11.12 km), then steep ~9% ascent 6.91..13.82 mi (+1000m in 11.12 km)
    const hillyTrack: [number, number, number, number, number][] = [
      [45.0, -110.0, 1000, 0.0, 0.0],
      [45.1, -110.0, 1000, 11.12, 6.91],
      [45.2, -110.0, 2000, 22.24, 13.82],
    ];
    sim.setTrackPoints(hillyTrack);
    sim.setMode('power');
    sim.setPower(150);
    expect(sim.mode()).toBe('power');
    expect(sim.powerWatts()).toBe(150);

    sim.seek(1.0);
    sim.start(undefined, hillyTrack, 60000);
    const flatSpeed = sim.simulatedSpeedKph();
    expect(flatSpeed).toBeGreaterThan(15);

    // Move onto steep ~9% climb; 150W uphill speed should drop significantly
    sim.seek(7.5);
    const climbSpeed150 = sim.simulatedSpeedKph();
    expect(climbSpeed150).toBeLessThan(flatSpeed * 0.65);

    // Increasing power to 250W increases simulated climbing speed immediately
    sim.setPower(250);
    const climbSpeed250 = sim.simulatedSpeedKph();
    expect(climbSpeed250).toBeGreaterThan(climbSpeed150);

    // Switching to Speed mode locks speed regardless of slope
    sim.setSpeed(18);
    sim.setMode('speed');
    expect(sim.simulatedSpeedKph()).toBe(18);
  });

  it('doubles and halves timeScale (1x..512x), accelerates time/distance while preserving true rider speed, and emits bounded substeps', () => {
    const steps: number[] = [];
    const unsub = sim.onSimulatedStep((step) => steps.push(step.mile));

    expect(sim.timeScale()).toBe(1);
    sim.halveTimeScale();
    expect(sim.timeScale()).toBe(1);

    sim.doubleTimeScale(); // 2x
    sim.doubleTimeScale(); // 4x
    sim.doubleTimeScale(); // 8x
    sim.doubleTimeScale(); // 16x
    expect(sim.timeScale()).toBe(16);

    sim.halveTimeScale(); // 8x
    expect(sim.timeScale()).toBe(8);

    sim.setTimeScale(64);
    expect(sim.timeScale()).toBe(64);

    sim.seek(0);
    sim.start(15, track, 60000);
    // 1 real second at 64x timeScale and 15 km/h = 64s * (15/3600) km = 0.2667 km = ~0.1657 mi
    sim.tick(1);
    expect(sim.simulatedSpeedKph()).toBe(15); // Rider speed stays 15 km/h
    expect(sim.elapsedSimSeconds()).toBeCloseTo(64, 4);
    expect(sim.simulatedMile()).toBeCloseTo((15 * 64) / (3600 * 1.609344), 3);

    // Even at 512x over multiple seconds, emitted substeps stay <= 0.032 mi (~50m) so climb tracking never teleports
    steps.length = 0;
    sim.setTimeScale(512);
    sim.tick(2); // 1024s = 4.267 km = 2.65 mi
    expect(steps.length).toBeGreaterThan(50);
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i] - steps[i - 1]).toBeLessThanOrEqual(0.032);
    }

    sim.setTimeScale(9999);
    expect(sim.timeScale()).toBe(512);

    unsub();
  });
});
