import { TestBed } from '@angular/core/testing';
import { CategoryFilterComponent } from './category-filter.component';
import { AVAILABLE_CATEGORIES } from '../../data/models/waypoint.model';

describe('CategoryFilterComponent', () => {
  it('renders categories and emits selectAll', async () => {
    await TestBed.configureTestingModule({
      imports: [CategoryFilterComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(CategoryFilterComponent);
    const selectAllSpy = vi.fn();
    fixture.componentInstance.selectAll.subscribe(selectAllSpy);
    fixture.componentRef.setInput('selectedCategories', new Set(AVAILABLE_CATEGORIES.map((c) => c.key)));
    fixture.detectChanges();

    const allBtn = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    allBtn.click();
    expect(selectAllSpy).toHaveBeenCalledTimes(1);
  });
});
