import { TestBed } from '@angular/core/testing';
import { SettingsService } from './settings.service';
import { UserSettingsStorageService } from '../../system/storage/user-settings-storage.service';

describe('framework SettingsService', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('computes riderBodyWeightKg independently from bike and water mass', () => {
    const service = TestBed.inject(SettingsService);
    expect(service.riderBodyWeightKg()).toBe(75);
    expect(service.totalSystemMassKg()).toBe(89);

    service.setRiderWeight(70);
    service.setBikeWeight(15);
    service.setWaterCapacity(3);

    expect(service.riderBodyWeightKg()).toBe(70);
    expect(service.totalSystemMassKg()).toBe(88);
  });

  it('returns 0 for unvisited routes and falls back to currentLocationMile only when routeId is null', () => {
    const service = TestBed.inject(SettingsService);
    service.saveLocation('tour-divide-2025', 120.5);
    expect(service.getLocationForRoute('tour-divide-2025')).toBe(120.5);
    expect(service.getLocationForRoute('colorado-trail')).toBe(0);
    expect(service.getLocationForRoute(null)).toBe(120.5);
  });

  it('persists once per non-location setter and debounces saveLocation writes', () => {
    const storage = TestBed.inject(UserSettingsStorageService);
    const saveSpy = vi.spyOn(storage, 'saveSettings');
    const service = TestBed.inject(SettingsService);
    saveSpy.mockClear();

    service.setPower(180);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    saveSpy.mockClear();
    service.saveLocation('ct', 10);
    service.saveLocation('ct', 11);
    service.saveLocation('ct', 12);
    expect(saveSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(250);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(service.getLocationForRoute('ct')).toBe(12);
  });

  it('calls registered reset handlers and does not re-persist on clearAllLocalStorage()', () => {
    const storage = TestBed.inject(UserSettingsStorageService);
    const saveSpy = vi.spyOn(storage, 'saveSettings');
    const clearSpy = vi.spyOn(storage, 'clearStorage');
    const service = TestBed.inject(SettingsService);

    const resetHook = vi.fn();
    const unsub = service.registerResetHandler(resetHook);

    service.setPower(220);
    service.saveLocation('ct', 50);
    saveSpy.mockClear();

    service.clearAllLocalStorage();
    vi.advanceTimersByTime(1000);

    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(resetHook).toHaveBeenCalledTimes(1);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(service.riderPowerWatts()).toBe(150);
    expect(service.currentLocationMile()).toBe(0);

    unsub();
    service.clearAllLocalStorage();
    expect(resetHook).toHaveBeenCalledTimes(1);
  });
});
