import { TestBed } from '@angular/core/testing';
import { ToastService } from './toast.service';

describe('framework ToastService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows, auto-dismisses, and clears toasts cleanly', () => {
    const service = TestBed.inject(ToastService);
    const id = service.showSuccess('Saved', 1000);
    expect(service.activeToasts().length).toBe(1);
    expect(service.currentToast()?.id).toBe(id);

    vi.advanceTimersByTime(1000);
    expect(service.activeToasts().length).toBe(0);

    service.showWarning('Heads up', 5000);
    service.showError('Boom', 0);
    expect(service.activeToasts().length).toBe(2);
    service.clear();
    expect(service.activeToasts().length).toBe(0);
  });
});
