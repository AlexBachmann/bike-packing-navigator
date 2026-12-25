import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ResupplyDistanceSelectorComponent } from './resupply-distance-selector.component';
import { ResupplyRecipeCardComponent } from './resupply-recipe-card.component';
import { ResupplyRecipeFormModalComponent } from './resupply-recipe-form-modal.component';

describe('Presentation Resupply Planner Components', () => {
  it('should add and remove exactly ONE ingredient row in ResupplyRecipeFormModalComponent', () => {
    TestBed.configureTestingModule({ imports: [ResupplyRecipeFormModalComponent] });
    const fixture: ComponentFixture<ResupplyRecipeFormModalComponent> = TestBed.createComponent(
      ResupplyRecipeFormModalComponent,
    );
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('mode', 'add');
    fixture.componentRef.setInput('departments', ['Produce', 'Snacks/Candy']);
    fixture.detectChanges();

    const getRowCount = () =>
      fixture.nativeElement.querySelectorAll('[data-testid="edit-ingredient-row"]').length;
    expect(getRowCount()).toBe(1);

    const addBtn = fixture.nativeElement.querySelector(
      '[data-testid="edit-add-ingredient-btn"]',
    ) as HTMLButtonElement;
    addBtn.click();
    fixture.detectChanges();
    expect(getRowCount()).toBe(2);

    const removeBtns = fixture.nativeElement.querySelectorAll(
      'button[aria-label="Remove ingredient"]',
    );
    (removeBtns[0] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(getRowCount()).toBe(1);
  });

  it('should show inline validation error when submitting empty recipe name', () => {
    TestBed.configureTestingModule({ imports: [ResupplyRecipeFormModalComponent] });
    const fixture: ComponentFixture<ResupplyRecipeFormModalComponent> = TestBed.createComponent(
      ResupplyRecipeFormModalComponent,
    );
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('mode', 'add');
    fixture.detectChanges();

    fixture.componentInstance.submit();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="recipe-name-error"]')?.textContent,
    ).toContain('Please enter a recipe name');
  });

  it('should track duplicate ingredient names in ResupplyRecipeCardComponent without collision', () => {
    TestBed.configureTestingModule({ imports: [ResupplyRecipeCardComponent] });
    const fixture: ComponentFixture<ResupplyRecipeCardComponent> = TestBed.createComponent(
      ResupplyRecipeCardComponent,
    );
    fixture.componentRef.setInput('recipe', {
      id: 'dup-test',
      name: 'Double Item',
      description: 'Tests $index tracking',
      category: 'quick_bite',
      servings: 1,
      nutrients: { calories: 300, carbs: 40, protein: 10, fat: 8, sodium: 200, fluids: 0 },
      ingredients: [
        { name: 'Salt', quantity: 1, unit: 'tsp', department: 'Canned/Protein' },
        { name: 'Salt', quantity: 2, unit: 'g', department: 'Canned/Protein' },
      ],
    });
    expect(() => fixture.detectChanges()).not.toThrow();
    expect(fixture.nativeElement.textContent).toContain('(Quick Bite)');
  });

  it('should display unit-aware threshold text in ResupplyDistanceSelectorComponent', () => {
    TestBed.configureTestingModule({ imports: [ResupplyDistanceSelectorComponent] });
    const fixture: ComponentFixture<ResupplyDistanceSelectorComponent> = TestBed.createComponent(
      ResupplyDistanceSelectorComponent,
    );
    fixture.componentRef.setInput('upcomingStops', []);
    fixture.componentRef.setInput('targetDistance', 50);
    fixture.componentRef.setInput('unit', 'miles');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('6.2 mi');

    fixture.componentRef.setInput('unit', 'km');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('10 km');
  });
});
