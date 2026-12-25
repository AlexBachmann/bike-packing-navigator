import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { WelcomeScreenComponent } from './welcome-screen.component';
import { AppShellViewModel } from '../../features/app-shell/app-shell.viewmodel';

describe('WelcomeScreenComponent', () => {
  it('emits routeSelect once without directly calling manifestService.selectRoute', async () => {
    await TestBed.configureTestingModule({
      imports: [WelcomeScreenComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(WelcomeScreenComponent);
    const shellVm = TestBed.inject(AppShellViewModel);
    const selectSpy = vi.spyOn(shellVm.manifestService, 'selectRoute');
    const emitted: string[] = [];
    fixture.componentInstance.routeSelect.subscribe((id) => emitted.push(id));

    fixture.componentInstance.onSelect('colorado-trail');
    expect(emitted).toEqual(['colorado-trail']);
    expect(selectSpy).not.toHaveBeenCalled();
  });

  it('renders onboarding tip and Import Custom GPX button', async () => {
    await TestBed.configureTestingModule({
      imports: [WelcomeScreenComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(WelcomeScreenComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Offline tip:');
    expect(text).toContain('Import Custom GPX');
  });
});
