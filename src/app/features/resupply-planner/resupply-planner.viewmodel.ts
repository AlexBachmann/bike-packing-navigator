import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { DEFAULT_RESUPPLY_RECIPES } from '../../data/datasets/resupply-recipes.data';
import { PlaceOpenStatus, evaluatePlaceOpenStatus } from '../../data/math/opening-hours';
import { KM_PER_MILE, MILES_PER_KM, formatDurationHours } from '../../data/math/units';
import {
  DayScheduleSummary,
  DietaryTag,
  GroceryDepartment,
  Ingredient,
  MultiStopItinerarySummary,
  NutrientFulfillment,
  NutrientTargets,
  Recipe,
  RecipeCategory,
} from '../../data/models/resupply.model';
import { DistanceUnit, isPhysicsPaceMode } from '../../data/models/settings.model';
import { Place } from '../../data/models/waypoint.model';
import { ToastService } from '../../framework/notifications/toast.service';
import { EtaPhysicsService } from '../../framework/physics/eta-physics.service';
import { ResupplyCatalogService } from '../../framework/resupply/resupply-catalog.service';
import {
  MultiStopLegInput,
  ResupplyPhysicsService,
  RiderDemographics,
  SolarScheduleBounds,
  WeatherHydrationConditions,
} from '../../framework/resupply/resupply-physics.service';
import {
  DEPARTMENT_ICONS,
  DEPARTMENT_ORDER,
  ResupplyShoppingListService,
} from '../../framework/resupply/resupply-shopping-list.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { WeatherService } from '../../framework/weather/weather.service';
import { ClipboardHapticsService } from '../../system/hardware/clipboard-haptics.service';
import { PwaInstallService } from '../../system/hardware/pwa-install.service';

export const MIN_RESUPPLY_DISTANCE_KM = 10;

export interface ResupplyStopItem {
  id: string;
  name: string;
  town?: string;
  routeMile: number;
  distAhead: number;
  distAheadMiles: number;
  distAheadKm: number;
  estimatedHours: number;
  timeFormatted: string;
  badgeIcon: string;
  badgeLabel: string;
  openStatus?: PlaceOpenStatus;
  isClosedTemporarily?: boolean;
  isClosedAtEta?: boolean;
}

export const ALL_DIETARY_TAGS: readonly { tag: DietaryTag; label: string }[] = [
  { tag: 'vegan', label: 'Vegan' },
  { tag: 'gluten_free', label: 'Gluten-Free' },
  { tag: 'nut_free', label: 'Nut-Free' },
  { tag: 'dairy_free', label: 'Dairy-Free' },
];

function parseIsoClockToFractionalHour(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const timePart = iso.includes('T') ? iso.split('T')[1] : iso;
  const [hStr, mStr] = timePart.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return undefined;
  return h + m / 60;
}

export interface ResupplyRecipeFormPayload {
  name: string;
  description: string;
  category: RecipeCategory;
  servings: number;
  nutrients: {
    calories: number;
    carbs: number;
    protein: number;
    fat: number;
    sodium: number;
    fluids: number;
  };
  ingredients: Ingredient[];
}

export function formatCategory(category?: string): string {
  if (!category) return '';
  if (category === 'quick_bite') return 'Quick Bite';
  return category.charAt(0).toUpperCase() + category.slice(1);
}

/**
 * Root-scoped ViewModel so resupply plan state persists across tab switches.
 */
@Injectable({
  providedIn: 'root',
})
export class ResupplyPlannerViewModel {
  readonly routeService = inject(RouteDataService);
  readonly settings = inject(SettingsService);
  readonly physicsService = inject(ResupplyPhysicsService);
  readonly catalogService = inject(ResupplyCatalogService);
  readonly shoppingListService = inject(ResupplyShoppingListService);
  readonly pwaInstall = inject(PwaInstallService);
  readonly toastService = inject(ToastService);
  readonly etaPhysics = inject(EtaPhysicsService);
  readonly weatherService = inject(WeatherService);
  private readonly clipboard = inject(ClipboardHapticsService);

  readonly allDietaryTags = ALL_DIETARY_TAGS;
  private readonly localDietaryFilters = signal<DietaryTag[]>([]);
  private readonly localUnitSystem = signal<'imperial' | 'metric'>('imperial');
  private readonly localPackWeightEnabled = signal<boolean>(false);

  // Multi-stop chained itinerary builder state
  readonly itineraryExpanded = signal<boolean>(false);
  readonly itineraryLegs = signal<MultiStopLegInput[]>([
    { id: 'leg-1', name: 'Leg 1', distanceMiles: 50, ridingHours: 5.0 },
  ]);

  constructor() {
    effect(() => {
      const enabled = this.packWeightFeedbackEnabled();
      const massKg = this.estimatedConsumableMassKg();
      if (enabled && typeof this.settings.setPlannedConsumableMassKg === 'function') {
        this.settings.setPlannedConsumableMassKg(massKg);
      } else if (!enabled && typeof this.settings.setPlannedConsumableMassKg === 'function') {
        this.settings.setPlannedConsumableMassKg(0);
      }
    });
  }

  // Synced inputs from host component
  readonly currentMile = signal<number>(0);
  readonly unit = signal<DistanceUnit>('miles');

  // Planner View Mode
  readonly activeView = signal<'builder' | 'shopping-list'>('builder');
  readonly distanceSelectionMode = signal<'stops' | 'custom'>('stops');
  readonly targetDistance = signal<number>(50);
  readonly selectedStopId = signal<string | null>(null);

  // Day Schedule Controls
  readonly dailyRidingPercent = signal<number>(60);
  readonly targetSleepHours = signal<number>(6.0);

  // Recipe Catalog Filter & Search
  readonly recipeFilter = signal<'all' | RecipeCategory | 'custom' | 'favorite'>('all');
  readonly recipeSearch = signal<string>('');
  readonly favoriteCount = computed<number>(() => this.catalogService.favoriteRecipeIds().length);

  // Modals & UI Toggles
  readonly showEditModal = signal<boolean>(false);
  readonly showAddModal = signal<boolean>(false);
  readonly showResetConfirmModal = signal<boolean>(false);
  readonly showDeleteConfirmModal = signal<boolean>(false);
  readonly recipeToDelete = signal<Recipe | null>(null);
  readonly pwaBannerDismissed = signal<boolean>(false);

  // Form state
  readonly editingRecipeId = signal<string | null>(null);
  readonly currentEditingRecipe = computed<Recipe | null>(() => {
    const id = this.editingRecipeId();
    if (!id) return null;
    return this.catalogService.recipes().find((r) => r.id === id) || null;
  });
  readonly formName = signal<string>('');
  readonly formDescription = signal<string>('');
  readonly formCategory = signal<RecipeCategory>('meal');
  readonly formServings = signal<number>(1);
  readonly formCalories = signal<number>(500);
  readonly formCarbs = signal<number>(60);
  readonly formProtein = signal<number>(20);
  readonly formFat = signal<number>(15);
  readonly formSodium = signal<number>(500);
  readonly formFluids = signal<number>(0);
  readonly formIngredients = signal<Ingredient[]>([]);
  readonly formValidationError = signal<string | null>(null);

  // Shopping list checklist
  readonly checkedItemIds = signal<Set<string>>(new Set());

  readonly departments: GroceryDepartment[] = [...DEPARTMENT_ORDER];
  readonly departmentIcons = DEPARTMENT_ICONS;

  readonly distancePresets = computed<number[]>(() =>
    this.unit() === 'miles' ? [25, 50, 75, 100, 150] : [40, 80, 120, 160, 240],
  );

  readonly showPwaBanner = computed<boolean>(() => {
    if (this.pwaBannerDismissed()) return false;
    return !this.pwaInstall.isStandalone();
  });

  readonly upcomingStops = computed<ResupplyStopItem[]>(() => {
    const current = this.currentMile();
    const allPlaces = this.routeService.places();
    const isPower = isPhysicsPaceMode(this.settings.paceMode());
    if (isPower) {
      this.etaPhysics.cacheVersion();
    }
    const speed = Math.max(1.0, this.settings.avgSpeedMph());
    const activeUnit = this.unit();

    const isResupply = (p: Place): boolean => {
      const cat = (p.category || '').toLowerCase();
      const type = (p.type || '').toLowerCase();
      return (
        cat === 'grocery' ||
        cat === 'gas_station' ||
        cat === 'town' ||
        cat === 'water' ||
        type === 'convenience_store' ||
        type === 'supermarket' ||
        type === 'grocery' ||
        type === 'gas_station' ||
        type === 'town' ||
        type === 'locality' ||
        type === 'water'
      );
    };

    const stopsAhead = allPlaces
      .filter((p) => (p.route_mile - current) * KM_PER_MILE > MIN_RESUPPLY_DISTANCE_KM && isResupply(p))
      .slice(0, 25);

    const nowMs = Date.now();
    return stopsAhead.map((p) => {
      const distMiles = Math.max(0, p.route_mile - current);
      const distKm = distMiles * KM_PER_MILE;
      const distInUnit = activeUnit === 'miles' ? distMiles : distKm;

      let hours = isPower ? this.etaPhysics.calculateEtaSeconds(current, p.route_mile) / 3600 : 0;
      if (hours <= 0) {
        hours = distMiles / speed;
      }

      const arrivalDate = new Date(nowMs + hours * 3600 * 1000);
      const openStatus = evaluatePlaceOpenStatus(p, arrivalDate);
      const isClosedTemporarily =
        p.business_status === 'CLOSED_TEMPORARILY' || p.business_status === 'CLOSED_PERMANENTLY';
      const isClosedAtEta = openStatus.status === 'closed';

      let badgeIcon = '🛒';
      let badgeLabel = 'Grocery';
      const cat = (p.category || '').toLowerCase();
      const type = (p.type || '').toLowerCase();
      if (cat === 'town' || type === 'town' || type === 'locality') {
        badgeIcon = '🏘️';
        badgeLabel = 'Town';
      } else if (cat === 'gas_station' || type === 'gas_station') {
        badgeIcon = '⛽';
        badgeLabel = 'Gas / Store';
      } else if (cat === 'water' || type === 'water') {
        badgeIcon = '💧';
        badgeLabel = 'Water';
      }

      return {
        id: p.id,
        name: p.name,
        town: p.town,
        routeMile: p.route_mile,
        distAhead: Math.round(distInUnit * 10) / 10,
        distAheadMiles: distMiles,
        distAheadKm: distKm,
        estimatedHours: hours,
        timeFormatted: formatDurationHours(hours),
        badgeIcon,
        badgeLabel,
        openStatus,
        isClosedTemporarily,
        isClosedAtEta,
      };
    });
  });

  readonly targetDistanceMiles = computed<number>(() => {
    const dist = Math.max(0.1, this.targetDistance());
    return this.unit() === 'miles' ? dist : dist * MILES_PER_KM;
  });

  readonly effectivePowerWatts = computed<number>(() =>
    typeof (this.settings as { effectivePowerWatts?: () => number }).effectivePowerWatts === 'function'
      ? (this.settings as { effectivePowerWatts: () => number }).effectivePowerWatts()
      : this.settings.riderPowerWatts(),
  );

  readonly estimatedRidingHours = computed<number>(() => {
    const distMiles = this.targetDistanceMiles();
    const current = this.currentMile();
    const isPower = isPhysicsPaceMode(this.settings.paceMode());
    if (isPower) {
      this.etaPhysics.cacheVersion();
    }
    let hours = isPower ? this.etaPhysics.calculateEtaSeconds(current, current + distMiles) / 3600 : 0;
    if (hours <= 0) {
      const speed = Math.max(1.0, this.settings.avgSpeedMph());
      hours = distMiles / speed;
    }
    return Math.max(0.01, hours);
  });

  readonly riderDemographics = computed<RiderDemographics | undefined>(() => {
    const hasHeight = typeof this.settings.riderHeightCm === 'function';
    const hasAge = typeof this.settings.riderAgeYears === 'function';
    const hasSex = typeof this.settings.riderSex === 'function';
    if (!hasHeight && !hasAge && !hasSex) return undefined;
    return {
      heightCm: hasHeight ? (this.settings.riderHeightCm() ?? undefined) : 175,
      ageYears: hasAge ? (this.settings.riderAgeYears() ?? undefined) : 35,
      isMale: hasSex ? this.settings.riderSex() === 'male' : true,
    };
  });

  readonly activeWeatherConditions = computed<WeatherHydrationConditions | undefined>(() => {
    if (
      typeof this.weatherService.currentWeather !== 'function' ||
      typeof this.weatherService.getConditionsAtKmAndTimestamp !== 'function'
    ) {
      return undefined;
    }
    const curr = this.weatherService.currentWeather();
    const segs =
      typeof this.weatherService.segmentForecasts === 'function'
        ? this.weatherService.segmentForecasts()
        : [];
    if (!curr && segs.length === 0) {
      return undefined;
    }
    const midKm = (this.currentMile() + this.targetDistanceMiles() / 2) * KM_PER_MILE;
    const midArrivalUnix = Math.floor(Date.now() / 1000 + (this.estimatedRidingHours() * 3600) / 2);
    const snap = this.weatherService.getConditionsAtKmAndTimestamp(midKm, midArrivalUnix);
    return {
      apparentTempC: snap.apparentTempC ?? snap.tempC,
      relativeHumidity: snap.relativeHumidity,
    };
  });

  readonly activeSolarBounds = computed<SolarScheduleBounds | undefined>(() => {
    if (typeof this.weatherService.getDailySunForKm !== 'function') return undefined;
    const sun = this.weatherService.getDailySunForKm(this.currentMile() * KM_PER_MILE);
    if (!sun) return undefined;
    return {
      sunriseHour: parseIsoClockToFractionalHour(sun.sunrise),
      sunsetHour: parseIsoClockToFractionalHour(sun.sunset),
    };
  });

  readonly dietaryFilters = computed<DietaryTag[]>(() =>
    typeof this.settings.dietaryFilters === 'function'
      ? this.settings.dietaryFilters()
      : this.localDietaryFilters(),
  );

  readonly ingredientUnitSystem = computed<'imperial' | 'metric'>(() =>
    typeof this.settings.ingredientUnitSystem === 'function'
      ? this.settings.ingredientUnitSystem()
      : this.localUnitSystem(),
  );

  readonly packWeightFeedbackEnabled = computed<boolean>(() =>
    typeof this.settings.packWeightFeedbackEnabled === 'function'
      ? this.settings.packWeightFeedbackEnabled()
      : this.localPackWeightEnabled(),
  );

  readonly estimatedConsumableMassKg = computed<number>(() => {
    const items = this.catalogService.selectedItems();
    let totalGrams = 0;
    for (const item of items) {
      if (!item.enabled || item.quantity <= 0) continue;
      const foodG = item.recipe.weightGrams ?? Math.round((item.recipe.nutrients.calories || 0) / 4.2);
      const fluidG = item.recipe.nutrients.fluids || 0;
      totalGrams += (foodG + fluidG) * item.quantity;
    }
    return Math.round((totalGrams / 1000) * 100) / 100;
  });

  readonly dayScheduleSummary = computed<DayScheduleSummary>(() => {
    return this.physicsService.simulateDaySchedule(
      this.estimatedRidingHours(),
      {
        dailyRidingPercent: this.dailyRidingPercent() / 100.0,
        targetSleepHours: this.targetSleepHours(),
        prepWakeHours: 1.0,
        departureHour: 8.0,
        nightfallHour: 21.0,
      },
      this.activeSolarBounds(),
    );
  });

  readonly safetyBufferPercent = computed(() => this.catalogService.safetyBufferPercent());

  /**
   * Passes rider BODY weight ONLY (excluding bike & water), plus optional demographics
   * and weather conditions, to BMR/nutrient calculation.
   */
  readonly nutrientTargets = computed<NutrientTargets>(() => {
    return this.physicsService.calculateNutrientTargets(
      this.targetDistanceMiles(),
      this.estimatedRidingHours(),
      this.dayScheduleSummary(),
      this.settings.riderBodyWeightKg(),
      this.effectivePowerWatts(),
      this.catalogService.userCalorieAdjustment(),
      this.catalogService.safetyBufferPercent(),
      this.riderDemographics(),
      this.activeWeatherConditions(),
    );
  });

  readonly multiStopItinerary = computed<MultiStopItinerarySummary>(() => {
    return this.physicsService.simulateMultiStopItinerary(
      this.itineraryLegs(),
      {
        dailyRidingPercent: this.dailyRidingPercent() / 100.0,
        targetSleepHours: this.targetSleepHours(),
      },
      this.settings.riderBodyWeightKg(),
      this.effectivePowerWatts(),
      this.riderDemographics(),
      this.activeWeatherConditions(),
    );
  });

  readonly fulfillment = computed<NutrientFulfillment>(() => {
    return this.physicsService.calculateFulfillment(
      this.catalogService.activeNutrients(),
      this.nutrientTargets(),
    );
  });

  readonly filteredRecipes = computed<Recipe[]>(() => {
    const all = this.catalogService.recipes();
    const filter = this.recipeFilter();
    const search = this.recipeSearch().toLowerCase().trim();

    const activeDietary = this.dietaryFilters();
    const filtered = all.filter((r) => {
      if (filter === 'favorite' && !this.catalogService.isFavorite(r.id)) return false;
      if (filter === 'custom' && !r.isCustom) return false;
      if (filter === 'meal' && r.category !== 'meal' && r.category !== 'quick_bite') return false;
      if (filter === 'snack' && r.category !== 'snack') return false;
      if (filter === 'drink' && r.category !== 'drink') return false;

      if (activeDietary.length > 0) {
        const tags = r.dietaryTags || [];
        if (!activeDietary.every((tag) => tags.includes(tag))) return false;
      }

      if (search) {
        const matchName = r.name.toLowerCase().includes(search);
        const matchDesc = r.description.toLowerCase().includes(search);
        const matchIng = r.ingredients.some((i) => i.name.toLowerCase().includes(search));
        if (!matchName && !matchDesc && !matchIng) return false;
      }

      return true;
    });

    return [...filtered].sort((a, b) => {
      const aFav = this.catalogService.isFavorite(a.id);
      const bFav = this.catalogService.isFavorite(b.id);
      if (aFav && !bFav) return -1;
      if (!aFav && bFav) return 1;
      return 0;
    });
  });

  readonly aggregatedGroceryItems = computed(() => {
    const items = this.shoppingListService.aggregateIngredients(this.catalogService.selectedItems());
    const checked = this.checkedItemIds();
    return items.map((item) => ({
      ...item,
      checked: checked.has(item.id),
    }));
  });

  readonly departmentGroups = computed(() => {
    return this.shoppingListService.groupByDepartment(this.aggregatedGroceryItems());
  });

  readonly totalGroceryItemsCount = computed(() => this.aggregatedGroceryItems().length);

  /**
   * Updates active distance unit and converts `targetDistance` so e.g. 50 mi becomes 80.5 km.
   */
  setUnit(nextUnit: DistanceUnit): void {
    const prevUnit = this.unit();
    if (prevUnit === nextUnit) return;

    const currentDist = this.targetDistance();
    const converted =
      nextUnit === 'km' ? currentDist * KM_PER_MILE : currentDist * MILES_PER_KM;
    this.unit.set(nextUnit);
    this.targetDistance.set(Math.max(1, Math.min(2000, Math.round(converted * 10) / 10)));
  }

  selectStop(stop: ResupplyStopItem): void {
    this.selectedStopId.set(stop.id);
    this.targetDistance.set(stop.distAhead);
  }

  setCustomDistance(dist: number): void {
    if (!Number.isFinite(dist)) return;
    const clamped = Math.max(1, Math.min(2000, Math.round(dist * 10) / 10));
    this.targetDistance.set(clamped);
    this.selectedStopId.set(null);
  }

  adjustDistance(delta: number): void {
    this.setCustomDistance(this.targetDistance() + delta);
  }

  onCustomDistanceInputChange(value: number): void {
    if (Number.isFinite(value) && value > 0) {
      this.setCustomDistance(value);
    }
  }

  onRidingPercentChange(val: number): void {
    if (!Number.isFinite(val)) return;
    this.dailyRidingPercent.set(Math.max(20, Math.min(85, Math.round(val))));
  }

  onSleepHoursChange(val: number): void {
    if (!Number.isFinite(val)) return;
    this.targetSleepHours.set(Math.max(2, Math.min(12, Math.round(val * 10) / 10)));
  }

  adjustBufferPercent(delta: number): void {
    this.catalogService.adjustSafetyBufferPercent(delta);
  }

  adjustCalories(delta: number): void {
    if (delta === 100) {
      this.adjustBufferPercent(5);
    } else if (delta === -100) {
      this.adjustBufferPercent(-5);
    } else {
      this.catalogService.adjustUserCalories(delta);
    }
  }

  isFavorite(recipeId: string): boolean {
    return this.catalogService.isFavorite(recipeId);
  }

  toggleFavorite(recipeId: string): void {
    this.catalogService.toggleFavorite(recipeId);
  }

  getRecipeQuantity(recipeId: string): number {
    const found = this.catalogService.selectedItems().find((i) => i.recipe.id === recipeId);
    return found ? found.quantity : 0;
  }

  isRecipeEnabled(recipeId: string): boolean {
    const found = this.catalogService.selectedItems().find((i) => i.recipe.id === recipeId);
    return found ? found.enabled : false;
  }

  toggleRecipe(recipeId: string): void {
    this.catalogService.toggleRecipe(recipeId);
  }

  adjustRecipeQuantity(recipeId: string, delta: number): void {
    this.catalogService.adjustQuantity(recipeId, delta);
  }

  formatCategory(category?: string): string {
    return formatCategory(category);
  }

  isModifiedDefault(recipe: Recipe): boolean {
    if (recipe.isCustom) return false;
    const original = DEFAULT_RESUPPLY_RECIPES.find((r) => r.id === recipe.id);
    if (!original) return false;
    return (
      JSON.stringify(recipe.nutrients) !== JSON.stringify(original.nutrients) ||
      recipe.servings !== original.servings ||
      JSON.stringify(recipe.ingredients) !== JSON.stringify(original.ingredients) ||
      recipe.name !== original.name ||
      recipe.description !== original.description
    );
  }

  resetRecipeToDefault(recipeId: string): void {
    this.catalogService.resetRecipeToDefault(recipeId);
    this.toastService.showSuccess('Recipe reset to default');
  }

  promptDeleteRecipe(target: Recipe | string): void {
    if (typeof target === 'string') {
      const found = this.catalogService.recipes().find((r) => r.id === target);
      this.recipeToDelete.set(found || null);
    } else {
      this.recipeToDelete.set(target);
    }
    this.showDeleteConfirmModal.set(true);
  }

  cancelDeleteModal(): void {
    this.showDeleteConfirmModal.set(false);
    this.recipeToDelete.set(null);
  }

  confirmDeleteRecipe(): void {
    const recipe = this.recipeToDelete();
    if (recipe) {
      this.deleteRecipe(recipe.id);
    }
    this.showDeleteConfirmModal.set(false);
    this.recipeToDelete.set(null);
  }

  deleteRecipe(recipeId: string): void {
    const r = this.catalogService.recipes().find((x) => x.id === recipeId);
    const name = r?.name || 'Recipe';
    this.catalogService.deleteRecipe(recipeId);
    this.toastService.showSuccess(`"${name}" deleted from list`);
  }

  openEditModal(recipe: Recipe): void {
    this.editingRecipeId.set(recipe.id);
    this.formValidationError.set(null);
    this.formName.set(recipe.name);
    this.formDescription.set(recipe.description);
    this.formCategory.set(recipe.category || 'meal');
    this.formServings.set(recipe.servings || 1);
    this.formCalories.set(recipe.nutrients.calories || 0);
    this.formCarbs.set(recipe.nutrients.carbs || 0);
    this.formProtein.set(recipe.nutrients.protein || 0);
    this.formFat.set(recipe.nutrients.fat || 0);
    this.formSodium.set(recipe.nutrients.sodium || 0);
    this.formFluids.set(recipe.nutrients.fluids || 0);
    this.formIngredients.set((recipe.ingredients || []).map((ing) => ({ ...ing })));
    this.showEditModal.set(true);
  }

  closeEditModal(): void {
    this.showEditModal.set(false);
    this.editingRecipeId.set(null);
    this.formValidationError.set(null);
  }

  saveEditedRecipe(): boolean {
    const id = this.editingRecipeId();
    if (!id) return false;

    const name = this.formName().trim();
    if (!name) {
      const msg = 'Please enter a recipe name';
      this.formValidationError.set(msg);
      this.toastService.showWarning(msg);
      return false;
    }

    this.catalogService.updateRecipe(id, {
      name,
      description: this.formDescription(),
      category: this.formCategory(),
      servings: Math.max(1, this.clampNonNegative(this.formServings(), 1)),
      nutrients: this.sanitizedNutrients(),
      ingredients: this.sanitizedIngredients(),
    });

    this.formValidationError.set(null);
    this.toastService.showSuccess('Recipe updated successfully');
    this.closeEditModal();
    return true;
  }

  openAddModal(): void {
    this.formValidationError.set(null);
    this.formName.set('');
    this.formDescription.set('');
    this.formCategory.set('meal');
    this.formServings.set(1);
    this.formCalories.set(500);
    this.formCarbs.set(60);
    this.formProtein.set(20);
    this.formFat.set(15);
    this.formSodium.set(500);
    this.formFluids.set(0);
    this.formIngredients.set([{ name: '', quantity: 1, unit: 'item', department: 'Snacks/Candy' }]);
    this.showAddModal.set(true);
  }

  closeAddModal(): void {
    this.showAddModal.set(false);
    this.formValidationError.set(null);
  }

  addFormIngredient(): void {
    this.formIngredients.update((list) => [
      ...list,
      { name: '', quantity: 1, unit: 'item', department: 'Snacks/Candy' },
    ]);
  }

  removeFormIngredient(index: number): void {
    this.formIngredients.update((list) => list.filter((_, i) => i !== index));
  }

  saveNewCustomRecipe(): boolean {
    const name = this.formName().trim();
    if (!name) {
      const msg = 'Please enter a recipe name';
      this.formValidationError.set(msg);
      this.toastService.showWarning(msg);
      return false;
    }

    this.catalogService.saveCustomRecipe({
      name,
      description: this.formDescription().trim() || 'Custom ultra-bikepacking recipe',
      category: this.formCategory(),
      servings: Math.max(1, this.clampNonNegative(this.formServings(), 1)),
      nutrients: this.sanitizedNutrients(),
      ingredients: this.sanitizedIngredients(),
    });

    this.formValidationError.set(null);
    this.toastService.showSuccess(`Added "${name}" to recipe catalog`);
    this.closeAddModal();
    return true;
  }

  onSaveRecipeForm(data: ResupplyRecipeFormPayload): boolean {
    this.formName.set(data.name);
    this.formDescription.set(data.description);
    this.formCategory.set(data.category);
    this.formServings.set(Math.max(1, this.clampNonNegative(data.servings, 1)));
    this.formCalories.set(this.clampNonNegative(data.nutrients.calories));
    this.formCarbs.set(this.clampNonNegative(data.nutrients.carbs));
    this.formProtein.set(this.clampNonNegative(data.nutrients.protein));
    this.formFat.set(this.clampNonNegative(data.nutrients.fat));
    this.formSodium.set(this.clampNonNegative(data.nutrients.sodium));
    this.formFluids.set(this.clampNonNegative(data.nutrients.fluids));
    this.formIngredients.set((data.ingredients || []).map((i) => ({ ...i })));

    if (this.showEditModal()) {
      return this.saveEditedRecipe();
    }
    if (this.showAddModal()) {
      return this.saveNewCustomRecipe();
    }
    return false;
  }

  openResetModal(): void {
    this.showResetConfirmModal.set(true);
  }

  cancelResetModal(): void {
    this.showResetConfirmModal.set(false);
  }

  confirmReset(): void {
    this.catalogService.resetQuantities(this.recipeFilter());
    this.checkedItemIds.set(new Set());
    this.showResetConfirmModal.set(false);
    const cat = this.recipeFilter();
    this.toastService.showSuccess(
      cat === 'all'
        ? 'All toggles and quantities reset to zero'
        : `${cat.charAt(0).toUpperCase() + cat.slice(1)} toggles and quantities reset to zero`,
    );
  }

  openResetAllModal(): void {
    this.openResetModal();
  }

  cancelResetAll(): void {
    this.cancelResetModal();
  }

  confirmResetAll(): void {
    this.catalogService.resetAllToDefault();
    this.checkedItemIds.set(new Set());
    this.showResetConfirmModal.set(false);
    this.toastService.showSuccess('All recipes reset to default catalog');
  }

  toggleItemChecked(itemId: string): void {
    this.checkedItemIds.update((set) => {
      const next = new Set(set);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  uncheckAllItems(): void {
    this.checkedItemIds.set(new Set());
  }

  toggleDietaryFilter(tag: DietaryTag): void {
    const current = this.dietaryFilters();
    const next = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
    if (typeof this.settings.setDietaryFilters === 'function') {
      this.settings.setDietaryFilters(next);
    } else {
      this.localDietaryFilters.set(next);
    }
  }

  setIngredientUnitSystem(system: 'imperial' | 'metric'): void {
    if (typeof this.settings.setIngredientUnitSystem === 'function') {
      this.settings.setIngredientUnitSystem(system);
    } else {
      this.localUnitSystem.set(system);
    }
  }

  setPackWeightFeedbackEnabled(enabled: boolean): void {
    if (typeof this.settings.setPackWeightFeedbackEnabled === 'function') {
      this.settings.setPackWeightFeedbackEnabled(enabled);
    } else {
      this.localPackWeightEnabled.set(enabled);
    }
  }

  addItineraryLeg(): void {
    this.itineraryLegs.update((legs) => {
      const idx = legs.length + 1;
      return [
        ...legs,
        { id: `leg-${Date.now()}-${idx}`, name: `Leg ${idx}`, distanceMiles: 50, ridingHours: 5.0 },
      ];
    });
  }

  removeItineraryLeg(id: string): void {
    this.itineraryLegs.update((legs) => (legs.length <= 1 ? legs : legs.filter((l) => l.id !== id)));
  }

  updateItineraryLeg(id: string, patch: Partial<MultiStopLegInput>): void {
    this.itineraryLegs.update((legs) => legs.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  async copyShoppingList(): Promise<boolean> {
    const text = this.shoppingListService.formatPlainText(
      this.departmentGroups(),
      this.ingredientUnitSystem(),
    );
    const copied = await this.clipboard.copyText(text);
    if (copied) {
      this.toastService.showSuccess('Shopping list copied to clipboard!');
    } else {
      this.toastService.show('Could not copy to clipboard', 'warning');
    }
    return copied;
  }

  dismissPwaBanner(): void {
    this.pwaBannerDismissed.set(true);
  }

  triggerPwaInstall(): void {
    this.pwaInstall.promptInstall();
  }

  private clampNonNegative(val: number, fallback = 0): number {
    return typeof val === 'number' && Number.isFinite(val) ? Math.max(0, val) : fallback;
  }

  private sanitizedNutrients() {
    return {
      calories: this.clampNonNegative(this.formCalories()),
      carbs: this.clampNonNegative(this.formCarbs()),
      protein: this.clampNonNegative(this.formProtein()),
      fat: this.clampNonNegative(this.formFat()),
      sodium: this.clampNonNegative(this.formSodium()),
      fluids: this.clampNonNegative(this.formFluids()),
    };
  }

  private sanitizedIngredients(): Ingredient[] {
    return this.formIngredients()
      .filter((i) => i.name && i.name.trim().length > 0)
      .map((i) => ({
        name: i.name.trim(),
        quantity: typeof i.quantity === 'number' && Number.isFinite(i.quantity) && i.quantity > 0
          ? i.quantity
          : 1,
        unit: i.unit ? i.unit.trim() : 'item',
        department: i.department,
      }));
  }
}
