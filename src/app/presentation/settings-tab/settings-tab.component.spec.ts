import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { SettingsTabComponent } from './settings-tab.component';
import { SettingsRiderRigComponent } from './settings-rider-rig.component';
import { SettingsOfflineMapsComponent } from './settings-offline-maps.component';

describe('SettingsTab presentation', () => {
  it('converts rider & bike min/max bounds when weightUnit is lbs', async () => {
    await TestBed.configureTestingModule({
      imports: [SettingsRiderRigComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsRiderRigComponent);
    fixture.componentRef.setInput('weightUnit', 'lbs');
    fixture.detectChanges();

    const riderInput = fixture.nativeElement.querySelector('#rider-weight-input') as HTMLInputElement;
    const bikeInput = fixture.nativeElement.querySelector('#bike-weight-input') as HTMLInputElement;
    expect(Number(riderInput.min)).toBeGreaterThan(60);
    expect(Number(riderInput.max)).toBeGreaterThan(500);
    expect(Number(bikeInput.max)).toBeGreaterThan(100);
  });

  it('uses IndexedDB copy (not OPFS) and emits setMapRenderer once', async () => {
    await TestBed.configureTestingModule({
      imports: [SettingsOfflineMapsComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsOfflineMapsComponent);
    const comp = fixture.componentInstance;
    const emitted: string[] = [];
    comp.setMapRenderer.subscribe((m) => emitted.push(m));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('IndexedDB');
    expect(fixture.nativeElement.textContent).not.toContain('OPFS');

    comp.onSetMapRenderer('raster');
    expect(emitted).toEqual(['raster']);
  });

  it('renders switch aria-labels and shared PWA install modal', async () => {
    await TestBed.configureTestingModule({
      imports: [SettingsTabComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsTabComponent);
    fixture.detectChanges();

    const switches = Array.from(fixture.nativeElement.querySelectorAll('[role="switch"]')) as HTMLElement[];
    expect(switches.length).toBeGreaterThan(0);
    for (const sw of switches) {
      expect(sw.getAttribute('aria-label')).toBeTruthy();
    }
    expect(fixture.nativeElement.querySelector('app-pwa-install-modal')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#rider-height-input')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#rider-age-input')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#rider-sex-select')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#audio-volume-slider')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Export Backup JSON');
    expect(fixture.nativeElement.textContent).toContain('Import Custom GPX');
  });

  it('shows Smart Auto Power telemetry & window panel when Smart mode is selected', async () => {
    await TestBed.configureTestingModule({
      imports: [SettingsTabComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsTabComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="smart-power-panel"]')).toBeNull();

    const smartBtn = fixture.nativeElement.querySelector('[data-testid="settings-mode-smart"]') as HTMLElement;
    smartBtn.click();
    fixture.detectChanges();

    const panel = fixture.nativeElement.querySelector('[data-testid="smart-power-panel"]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.textContent).toContain('30 min');
    expect(panel.textContent).toContain('60 min');
    expect(panel.textContent).toContain('Clear 24h Buffer');
  });
});
