import { TestBed } from '@angular/core/testing';
import { BottomNavComponent } from './bottom-nav.component';

describe('BottomNavComponent', () => {
  it('marks active tab with aria-current and emits tabChange', async () => {
    await TestBed.configureTestingModule({
      imports: [BottomNavComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(BottomNavComponent);
    const tabSpy = vi.fn();
    fixture.componentInstance.tabChange.subscribe(tabSpy);
    fixture.componentRef.setInput('activeTab', 'resupply');
    fixture.detectChanges();

    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
    const resupply = buttons.find((b) => b.textContent?.includes('Resupply'));
    const map = buttons.find((b) => b.textContent?.includes('Map'));
    expect(resupply?.getAttribute('aria-current')).toBe('page');
    expect(map?.getAttribute('aria-current')).toBeNull();
    map?.click();
    expect(tabSpy).toHaveBeenCalledWith('map');
  });
});
