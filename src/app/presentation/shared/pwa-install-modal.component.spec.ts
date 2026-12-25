import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PwaInstallModalComponent } from './pwa-install-modal.component';

describe('PwaInstallModalComponent', () => {
  let fixture: ComponentFixture<PwaInstallModalComponent>;
  let component: PwaInstallModalComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PwaInstallModalComponent]
    }).compileComponents();

    fixture = TestBed.createComponent(PwaInstallModalComponent);
    component = fixture.componentInstance;
  });

  it('renders nothing when closed', () => {
    fixture.componentRef.setInput('open', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
  });

  it('renders accessible dialog with iOS instructions and closes on Escape', () => {
    const closeSpy = vi.fn();
    component.close.subscribe(closeSpy);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('isIOS', true);
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(fixture.nativeElement.textContent).toContain('Add to Home Screen');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
