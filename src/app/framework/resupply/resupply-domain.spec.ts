import { TestBed } from '@angular/core/testing';
import { ResupplyCatalogService } from './resupply-catalog.service';
import { ResupplyPhysicsService } from './resupply-physics.service';
import { ResupplySelectionService } from './resupply-selection.service';
import { ResupplyShoppingListService } from './resupply-shopping-list.service';

describe('Framework Resupply Domain', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        ResupplyPhysicsService,
        ResupplySelectionService,
        ResupplyCatalogService,
        ResupplyShoppingListService,
      ],
    });
  });

  it('should reset both meal and quick_bite items when resetQuantities("meal") is called', () => {
    const selection = TestBed.inject(ResupplySelectionService);
    const catalog = TestBed.inject(ResupplyCatalogService);

    const meal = catalog.recipes().find((r) => r.category === 'meal')!;
    const quickBite = catalog.recipes().find((r) => r.category === 'quick_bite')!;
    const snack = catalog.recipes().find((r) => r.category === 'snack')!;

    catalog.setQuantity(meal.id, 2);
    catalog.setQuantity(quickBite.id, 3);
    catalog.setQuantity(snack.id, 4);

    catalog.resetQuantities('meal');

    expect(selection.recipeQuantities()[meal.id]).toBe(0);
    expect(selection.recipeQuantities()[quickBite.id]).toBe(0);
    expect(selection.recipeQuantities()[snack.id]).toBe(4);
  });

  it('should ignore non-finite values in setUserCalorieAdjustment', () => {
    const selection = TestBed.inject(ResupplySelectionService);
    selection.setUserCalorieAdjustment(250);
    selection.setUserCalorieAdjustment(NaN);
    selection.setUserCalorieAdjustment(Infinity);
    expect(selection.userCalorieAdjustment()).toBe(250);
  });

  it('should preserve ResupplyPhysicsService intentional contracts', () => {
    const physics = TestBed.inject(ResupplyPhysicsService);
    const fulfillment = physics.calculateFulfillment(
      { calories: 0, carbs: 0, protein: 0, fat: 0, sodium: 0, fluids: 0 },
      {
        baseCalories: 0,
        safetyBufferCalories: 0,
        safetyBufferPercent: 0,
        userAdjustmentCalories: 0,
        totalCaloriesTarget: 0,
        carbsTargetGrams: 0,
        proteinTargetGrams: 0,
        fatTargetGrams: 0,
        sodiumTargetMg: 0,
        potassiumTargetMg: 0,
        magnesiumTargetMg: 0,
        fluidsTargetMl: 0,
      },
    );
    expect(fulfillment.calories.percentage).toBe(100);
    expect(physics.formatDuration(50.5)).toBe('2d 2h');
    expect(physics.formatDuration(1.0)).toBe('1h 00m');
  });

  it('should preserve ResupplyShoppingListService header and empty ingredient key contracts', () => {
    const listService = TestBed.inject(ResupplyShoppingListService);
    expect(listService.formatPlainText([])).toContain('TOUR DIVIDE RESUPPLY SHOPPING LIST');

    const aggregated = listService.aggregateIngredients([
      {
        enabled: true,
        quantity: 1,
        recipe: {
          id: 'r1',
          name: 'Empty Ing',
          description: '',
          category: 'snack',
          servings: 1,
          nutrients: { calories: 100, carbs: 10, protein: 2, fat: 4, sodium: 50, fluids: 0 },
          ingredients: [{ name: '', quantity: 1, unit: '', department: 'Produce' }],
        },
      },
    ]);
    expect(aggregated[0].id).toBe('__');
  });
});
