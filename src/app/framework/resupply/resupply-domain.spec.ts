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

  it('should support personalized BMR demographics, weather-scaled hydration/sodium, GI carbs status, and solar schedule bounds', () => {
    const physics = TestBed.inject(ResupplyPhysicsService);
    const solarSchedule = physics.simulateDaySchedule(
      10,
      undefined,
      { sunriseHour: 6.0, sunsetHour: 20.0 },
    );
    expect(solarSchedule.ridingHours).toBe(10);

    const maleTargets = physics.calculateNutrientTargets(
      100,
      10,
      solarSchedule,
      75,
      150,
      0,
      0,
      { heightCm: 185, ageYears: 28, isMale: true },
    );
    const femaleTargets = physics.calculateNutrientTargets(
      100,
      10,
      solarSchedule,
      75,
      150,
      0,
      0,
      { heightCm: 162, ageYears: 45, isMale: false },
    );
    expect(maleTargets.baseCalories).toBeGreaterThan(femaleTargets.baseCalories);
    expect(maleTargets.weatherAdjusted).toBe(false);
    expect(maleTargets.fluidRateMlPerHour).toBe(650);
    expect(maleTargets.sodiumRateMgPerHour).toBe(600);
    expect(maleTargets.carbsPerHourGrams).toBeGreaterThan(0);
    expect(['low', 'optimal', 'high', 'excess']).toContain(maleTargets.giOxidationStatus);

    const hotTargets = physics.calculateNutrientTargets(
      100,
      10,
      solarSchedule,
      75,
      150,
      0,
      0,
      undefined,
      { apparentTempC: 38, relativeHumidity: 80 },
    );
    expect(hotTargets.weatherAdjusted).toBe(true);
    expect(hotTargets.fluidRateMlPerHour).toBe(1350);
    expect(hotTargets.sodiumRateMgPerHour).toBe(1200);
    expect(hotTargets.fluidsTargetMl).toBeGreaterThan(maleTargets.fluidsTargetMl);
    expect(hotTargets.sodiumTargetMg).toBeGreaterThan(maleTargets.sodiumTargetMg);
  });

  it('should simulate multi-stop itineraries carrying over surplus calories', () => {
    const physics = TestBed.inject(ResupplyPhysicsService);
    const itinerary = physics.simulateMultiStopItinerary([
      { id: 'leg-1', name: 'Banff -> Fernie', distanceMiles: 120, ridingHours: 11, packedCalories: 8000 },
      { id: 'leg-2', name: 'Fernie -> Whitefish', distanceMiles: 90, ridingHours: 8 },
    ]);

    expect(itinerary.legs.length).toBe(2);
    expect(itinerary.legs[0].carryoverCaloriesOut).toBeGreaterThan(0);
    expect(itinerary.totalDistanceMiles).toBe(210);
    expect(itinerary.totalRidingHours).toBe(19);
    expect(itinerary.peakPackWeightKg).toBeGreaterThan(0);
  });

  it('should convert oz/lb/fl oz to metric g/ml in formatPlainText while keeping imperial default unchanged', () => {
    const listService = TestBed.inject(ResupplyShoppingListService);
    const groups = listService.groupByDepartment([
      { id: 'oats__oz', name: 'Oats', totalQuantity: 10, unit: 'oz', department: 'Canned/Protein' },
      { id: 'rice__lb', name: 'Rice', totalQuantity: 1, unit: 'lb', department: 'Canned/Protein' },
      { id: 'mix__fl oz', name: 'Drink Mix', totalQuantity: 20, unit: 'fl oz', department: 'Beverages' },
    ]);

    const imperial = listService.formatPlainText(groups);
    expect(imperial).toContain('TOUR DIVIDE RESUPPLY SHOPPING LIST');
    expect(imperial).toContain('10 oz Oats');
    expect(imperial).toContain('1 lb Rice');
    expect(imperial).toContain('20 fl oz Drink Mix');

    const metric = listService.formatPlainText(groups, 'metric');
    expect(metric).toContain('283 g Oats');
    expect(metric).toContain('454 g Rice');
    expect(metric).toContain('591 ml Drink Mix');
  });
});
