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
});
