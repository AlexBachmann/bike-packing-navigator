import { TestBed } from '@angular/core/testing';
import {
  UserSettingsStorageService,
  MODERN_STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  MAP_RENDERER_KEY
} from './user-settings-storage.service';
import { DEFAULT_USER_SETTINGS } from '../../data/models/settings.model';

describe('system UserSettingsStorageService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('removes only app settings keys in clearStorage() without wiping unrelated keys', () => {
    localStorage.setItem('unrelated_github_io_key', 'keep-me');
    const service = TestBed.inject(UserSettingsStorageService);
    service.saveSettings({ ...DEFAULT_USER_SETTINGS, avgSpeedMph: 14, mapRenderer: 'raster' });

    expect(localStorage.getItem(MODERN_STORAGE_KEY)).toBeTruthy();
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeTruthy();
    expect(localStorage.getItem(MAP_RENDERER_KEY)).toBe('raster');

    service.clearStorage();

    expect(localStorage.getItem(MODERN_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(MAP_RENDERER_KEY)).toBeNull();
    expect(localStorage.getItem('unrelated_github_io_key')).toBe('keep-me');
  });

  it('persists and restores smart paceMode and smartPowerWindowMinutes', () => {
    const service = TestBed.inject(UserSettingsStorageService);
    service.saveSettings({
      ...DEFAULT_USER_SETTINGS,
      paceMode: 'smart',
      smartPowerWindowMinutes: 30
    });

    const loaded = service.loadSettings();
    expect(loaded.paceMode).toBe('smart');
    expect(loaded.smartPowerWindowMinutes).toBe(30);
  });
});
