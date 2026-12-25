import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { RouteSelectorModalComponent } from './route-selector-modal.component';

describe('RouteSelectorModalComponent', () => {
  it('clears focus timeout on destroy and ignores Space keydown from inner button', async () => {
    await TestBed.configureTestingModule({
      imports: [RouteSelectorModalComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    const fixture = TestBed.createComponent(RouteSelectorModalComponent);
    const component = fixture.componentInstance;
    const selected: string[] = [];
    component.routeSelect.subscribe((id) => selected.push(id));

    fixture.detectChanges();
    component.ngOnDestroy();
    expect(clearTimeoutSpy).toHaveBeenCalled();
    clearTimeoutSpy.mockRestore();

    const card = document.createElement('div');
    const innerBtn = document.createElement('button');
    card.appendChild(innerBtn);
    const innerEvent = {
      target: innerBtn,
      currentTarget: card,
      preventDefault: vi.fn()
    } as unknown as Event;
    component.onCardKeydown('route-a', innerEvent);
    expect(selected).toEqual([]);

    const cardEvent = {
      target: card,
      currentTarget: card,
      preventDefault: vi.fn()
    } as unknown as Event;
    component.onCardKeydown('route-a', cardEvent);
    expect(cardEvent.preventDefault).toHaveBeenCalled();
    expect(selected).toEqual(['route-a']);
  });

  it('renders Custom GPX badge and Delete button for custom routes without selecting the card', async () => {
    await TestBed.configureTestingModule({
      imports: [RouteSelectorModalComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(RouteSelectorModalComponent);
    const component = fixture.componentInstance;
    const deleteSpy = vi.spyOn(component.vm, 'deleteCustomRoute').mockResolvedValue();
    const selected: string[] = [];
    component.routeSelect.subscribe((id) => selected.push(id));

    fixture.componentRef.setInput('availableRoutes', [
      {
        id: 'custom-1',
        name: 'My Loop',
        shortName: 'ML',
        startLocation: 'Start',
        endLocation: 'Finish',
        totalDistanceMiles: 20,
        totalDistanceKm: 32,
        elevationGainFt: 2000,
        elevationGainM: 610,
        iconicCheckpoints: [],
        description: 'Custom route',
        startCoordinates: [40, -105],
        bounds: [[40, -105], [40.1, -105.1]],
        isCustom: true
      }
    ]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="custom-route-badge"]')?.textContent).toContain('Custom GPX');
    const deleteBtn = el.querySelector('[data-testid="delete-custom-route-btn"]') as HTMLButtonElement;
    expect(deleteBtn).not.toBeNull();
    deleteBtn.click();
    expect(deleteSpy).toHaveBeenCalledWith('custom-1');
    expect(selected).toEqual([]);
  });
});
