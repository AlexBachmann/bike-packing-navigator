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

  it('includes plannedConsumableMassKg in totalSystemMassKg only when packWeightFeedbackEnabled is true', () => {
    const service = TestBed.inject(SettingsService);
    service.setRiderWeight(70);
    service.setBikeWeight(14);
    service.setWaterCapacity(2);
    service.setPlannedConsumableMassKg(3.5);

    expect(service.packWeightFeedbackEnabled()).toBe(false);
    expect(service.totalSystemMassKg()).toBe(86);
    expect(service.riderBodyWeightKg()).toBe(70);

    service.setPackWeightFeedbackEnabled(true);
    expect(service.totalSystemMassKg()).toBe(89.5);
    expect(service.riderBodyWeightKg()).toBe(70);
  });

  it('persists new athlete, audio, HUD, dietary, and calibration settings across reloads', () => {
    const service = TestBed.inject(SettingsService);
    service.setRiderHeightCm(182);
    service.setRiderAgeYears(34);
    service.setRiderSex('female');
    service.setAudioMuted(true);
    service.setAudioVolume(1.5); // clamped to 1
    service.setAudioTurnChimesEnabled(false);
    service.setAudioProximityChimesEnabled(false);
    service.setNightHudMode('on');
    service.setBatterySaverGps(true);
    service.setPersistedCategories(['water', 'grocery']);
    service.setPersistedMapPoiFilter('water');
    service.setDietaryFilters(['vegan', 'gluten_free']);
    service.setIngredientUnitSystem('metric');
    service.setPaceCalibrationFactor(2.0); // clamped to 1.5

    expect(service.audioVolume()).toBe(1);
    expect(service.paceCalibrationFactor()).toBe(1.5);

    // Reload from storage into fresh instance
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const reloaded = TestBed.inject(SettingsService);

    expect(reloaded.riderHeightCm()).toBe(182);
    expect(reloaded.riderAgeYears()).toBe(34);
    expect(reloaded.riderSex()).toBe('female');
    expect(reloaded.audioMuted()).toBe(true);
    expect(reloaded.audioVolume()).toBe(1);
    expect(reloaded.audioTurnChimesEnabled()).toBe(false);
    expect(reloaded.audioProximityChimesEnabled()).toBe(false);
    expect(reloaded.nightHudMode()).toBe('on');
    expect(reloaded.batterySaverGps()).toBe(true);
    expect(reloaded.persistedCategories()).toEqual(['water', 'grocery']);
    expect(reloaded.persistedMapPoiFilter()).toBe('water');
    expect(reloaded.dietaryFilters()).toEqual(['vegan', 'gluten_free']);
    expect(reloaded.ingredientUnitSystem()).toBe('metric');
    expect(reloaded.paceCalibrationFactor()).toBe(1.5);

    reloaded.clearAllLocalStorage();
    expect(reloaded.paceCalibrationFactor()).toBe(1.0);
    expect(reloaded.ingredientUnitSystem()).toBe('imperial');
    expect(reloaded.audioMuted()).toBe(false);
    expect(reloaded.persistedCategories()).toBeNull();
  });

  it('exports and imports JSON backups including registered providers', () => {
    const service = TestBed.inject(SettingsService);
    let providerData: unknown = { favorites: ['pbj'] };
    const unsub = service.registerBackupProvider(
      'resupply',
      () => providerData,
      (incoming) => {
        providerData = incoming;
      }
    );

    service.setPower(210);
    service.setNightHudMode('off');
    const json = service.exportBackupJson();

    // Mutate state before restoring
    service.setPower(120);
    service.setNightHudMode('auto');
    providerData = { favorites: [] };

    expect(service.importBackupJson('not json').ok).toBe(false);
    expect(service.importBackupJson(JSON.stringify({ version: 99 })).ok).toBe(false);

    const result = service.importBackupJson(json);
    expect(result.ok).toBe(true);
    expect(service.riderPowerWatts()).toBe(210);
    expect(service.nightHudMode()).toBe('off');
    expect(providerData).toEqual({ favorites: ['pbj'] });

    unsub();
  });
});
