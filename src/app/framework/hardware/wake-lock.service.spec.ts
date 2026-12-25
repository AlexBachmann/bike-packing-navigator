import { TestBed } from '@angular/core/testing';
import { WakeLockService } from './wake-lock.service';
import { WakeLockAdapter } from '../../system/hardware/wake-lock.adapter';
import { PwaInstallService } from '../../system/hardware/pwa-install.service';
import { SettingsService } from '../settings/settings.service';

describe('framework WakeLockService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('blocks wake lock when not running in standalone mode and deduplicates concurrent requests', async () => {
    const adapter = TestBed.inject(WakeLockAdapter);
    const pwa = TestBed.inject(PwaInstallService);
    const settings = TestBed.inject(SettingsService);
    adapter.isSupported.set(true);
    settings.setKeepScreenAwake(true);

    let resolveReq!: (v: boolean) => void;
    const reqSpy = vi.spyOn(adapter, 'request').mockImplementation(
      () => new Promise<boolean>((resolve) => { resolveReq = resolve; })
    );

    const service = TestBed.inject(WakeLockService);

    pwa.setStandaloneForTesting(false);
    const blocked = await service.requestWakeLock();
    expect(blocked).toBe(false);
    expect(reqSpy).not.toHaveBeenCalled();

    // Pointerdown while not standalone must NOT request wake lock
    window.dispatchEvent(new Event('pointerdown'));
    expect(reqSpy).not.toHaveBeenCalled();

    pwa.setStandaloneForTesting(true);
    const p1 = service.requestWakeLock();
    const p2 = service.requestWakeLock();
    expect(reqSpy).toHaveBeenCalledTimes(1);

    resolveReq(true);
    expect(await Promise.all([p1, p2])).toEqual([true, true]);
  });
});
