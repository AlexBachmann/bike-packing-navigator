import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ResupplyDistanceSelectorComponent } from './resupply-distance-selector.component';
import { ResupplyNutrientDemandsComponent } from './resupply-nutrient-demands.component';
import { ResupplyRecipeCardComponent } from './resupply-recipe-card.component';
import { ResupplyRecipeFormModalComponent } from './resupply-recipe-form-modal.component';
import { ResupplyShoppingListComponent } from './resupply-shopping-list.component';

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

  it('should render weather-adjusted hydration badge, GI carb gauge, closed stop badges, and metric shopping list units', () => {
    TestBed.configureTestingModule({
      imports: [
        ResupplyNutrientDemandsComponent,
        ResupplyDistanceSelectorComponent,
        ResupplyShoppingListComponent,
      ],
    });

    const demandsFix = TestBed.createComponent(ResupplyNutrientDemandsComponent);
    demandsFix.componentRef.setInput('dailyRidingPercent', 60);
    demandsFix.componentRef.setInput('targetSleepHours', 6);
    demandsFix.componentRef.setInput('safetyBufferPercent', 0);
    demandsFix.componentRef.setInput('dayScheduleSummary', {
      ridingHours: 6,
      sleepHours: 0,
      prepWakeHours: 0,
      daytimeOffBikeHours: 1,
      totalElapsedHours: 7,
      sleepCyclesCount: 0,
      arrivalHour: 15,
      arrivesAfterNightfall: false,
    });
    demandsFix.componentRef.setInput('nutrientTargets', {
      baseCalories: 3000,
      safetyBufferCalories: 0,
      userAdjustmentCalories: 0,
      totalCaloriesTarget: 3000,
      carbsTargetGrams: 420,
      proteinTargetGrams: 110,
      fatTargetGrams: 100,
      sodiumTargetMg: 5400,
      potassiumTargetMg: 1300,
      magnesiumTargetMg: 255,
      fluidsTargetMl: 6000,
      weatherAdjusted: true,
      fluidRateMlPerHour: 1000,
      sodiumRateMgPerHour: 900,
      carbsPerHourGrams: 70,
      giOxidationStatus: 'optimal',
    });
    demandsFix.detectChanges();
    expect(demandsFix.nativeElement.querySelector('[data-testid="weather-adjusted-hydration-badge"]')).toBeTruthy();
    expect(demandsFix.nativeElement.querySelector('[data-testid="gi-carb-oxidation-gauge"]')?.textContent).toContain('70 g/hr');

    const distFix = TestBed.createComponent(ResupplyDistanceSelectorComponent);
    distFix.componentRef.setInput('targetDistance', 50);
    distFix.componentRef.setInput('upcomingStops', [
      {
        id: 's1',
        name: 'Seasonal Cafe',
        routeMile: 20,
        distAhead: 20,
        distAheadMiles: 20,
        distAheadKm: 32,
        estimatedHours: 2,
        timeFormatted: '2h 00m',
        badgeIcon: '🛒',
        badgeLabel: 'Grocery',
        isClosedTemporarily: true,
      },
      {
        id: 's2',
        name: 'Night Market',
        routeMile: 30,
        distAhead: 30,
        distAheadMiles: 30,
        distAheadKm: 48,
        estimatedHours: 3,
        timeFormatted: '3h 00m',
        badgeIcon: '🛒',
        badgeLabel: 'Grocery',
        isClosedAtEta: true,
      },
    ]);
    distFix.detectChanges();
    expect(distFix.nativeElement.querySelector('[data-testid="stop-closed-temp-badge"]')).toBeTruthy();
    expect(distFix.nativeElement.querySelector('[data-testid="stop-closed-eta-badge"]')).toBeTruthy();

    const listFix = TestBed.createComponent(ResupplyShoppingListComponent);
    listFix.componentRef.setInput('departmentGroups', [
      {
        department: 'Canned/Protein',
        items: [{ id: 'oats__oz', name: 'Oats', totalQuantity: 10, unit: 'oz', department: 'Canned/Protein' }],
      },
    ]);
    listFix.componentRef.setInput('unitSystem', 'metric');
    listFix.detectChanges();
    expect(listFix.nativeElement.textContent).toContain('283 g');
  });
});
