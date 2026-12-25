import { TestBed } from '@angular/core/testing';
import { AnalyticsService } from './analytics.service';
import { NetworkStatusService } from '../../system/network/network-status.service';
import { AnalyticsTransportService } from '../../system/analytics/analytics-transport.service';
import { SettingsService } from '../settings/settings.service';

describe('framework AnalyticsService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('rejects non-finite approx_lat/approx_lng and strips exact coordinates/PII', () => {
    const service = TestBed.inject(AnalyticsService);
    const clean = service.sanitizeParams({
      approx_lat: Number.POSITIVE_INFINITY,
      approx_lng: Number.NaN,
      lat: 45.1234,
      email: 'a@b.com',
      route_state: 'MT',
      total_miles: 500
    });

    expect(clean['approx_lat']).toBeUndefined();
    expect(clean['approx_lng']).toBeUndefined();
    expect(clean['lat']).toBeUndefined();
    expect(clean['email']).toBeUndefined();
    expect(clean['route_state']).toBe('MT');
    expect(clean['total_miles']).toBe(500);
  });

  it('rounds finite approx coordinates and notifies SW when telemetry is disabled', () => {
    const transport = TestBed.inject(AnalyticsTransportService);
    const settings = TestBed.inject(SettingsService);
    const net = TestBed.inject(NetworkStatusService);
    const swSpy = vi.spyOn(transport, 'notifyServiceWorkerFlush');
    const sendSpy = vi.spyOn(transport, 'sendEvent').mockReturnValue(true);

    const service = TestBed.inject(AnalyticsService);
    service.isDntActive.set(false);
    net.setOnline(true);

    const clean = service.sanitizeParams({ approx_lat: 46.5432, approx_lng: -112.0912 });
    expect(clean['approx_lat']).toBe(46.5);
    expect(clean['approx_lng']).toBe(-112.1);

    service.trackTabChanged('map');
    expect(sendSpy).toHaveBeenCalledWith('tab_changed', expect.objectContaining({ tab_name: 'map' }));

    settings.setAnonymousTelemetryEnabled(false);
    TestBed.flushEffects();
    expect(swSpy).toHaveBeenCalledWith('CLEAR_OFFLINE_ANALYTICS');
  });
});
