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
});
