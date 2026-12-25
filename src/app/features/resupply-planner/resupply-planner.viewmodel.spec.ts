import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { ToastService } from '../../framework/notifications/toast.service';
import { EtaPhysicsService } from '../../framework/physics/eta-physics.service';
import { ResupplyPhysicsService } from '../../framework/resupply/resupply-physics.service';
import { RouteDataService } from '../../framework/route/route-data.service';
import { SettingsService } from '../../framework/settings/settings.service';
import { ClipboardHapticsService } from '../../system/hardware/clipboard-haptics.service';
import { ResupplyPlannerViewModel } from './resupply-planner.viewmodel';

describe('ResupplyPlannerViewModel', () => {
  let vm: ResupplyPlannerViewModel;
  let clipboardMock: { copyText: ReturnType<typeof vi.fn>; vibrate: ReturnType<typeof vi.fn> };
  let physicsSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    clipboardMock = {
      copyText: vi.fn().mockResolvedValue(true),
      vibrate: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        {
          provide: RouteDataService,
          useValue: {
            places: signal([
              {
                id: 'stop-1',
                name: 'General Store',
                category: 'grocery',
                type: 'grocery',
                route_mile: 10.0,
                location: { lat: 45, lon: -110 },
              },
            ]),
          },
        },
        {
          provide: SettingsService,
          useValue: {
            paceMode: signal('speed'),
            avgSpeedMph: signal(10),
            riderBodyWeightKg: signal(72),
            totalSystemMassKg: signal(95),
            riderPowerWatts: signal(160),
          },
        },
        {
          provide: EtaPhysicsService,
          useValue: { calculateEtaSeconds: () => 3600 },
        },
        { provide: ClipboardHapticsService, useValue: clipboardMock },
        ToastService,
      ],
    });

    const physics = TestBed.inject(ResupplyPhysicsService);
    physicsSpy = vi.spyOn(physics, 'calculateNutrientTargets');
    vm = TestBed.inject(ResupplyPlannerViewModel);
  });

  it('should be root-scoped so planner state persists across injections', () => {
    vm.setCustomDistance(77);
    const secondRef = TestBed.inject(ResupplyPlannerViewModel);
    expect(secondRef).toBe(vm);
    expect(secondRef.targetDistance()).toBe(77);
  });

  it('should pass riderBodyWeightKg (not totalSystemMassKg) to BMR nutrient target calculation', () => {
    vm.nutrientTargets();
    expect(physicsSpy).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      expect.any(Object),
      72, // rider body weight ONLY, NOT 95 kg total system mass
      160,
      expect.any(Number),
      expect.any(Number),
      undefined,
      undefined,
    );
  });

  it('should convert targetDistance when toggling between miles and km', () => {
    vm.unit.set('miles');
    vm.setCustomDistance(50);

    vm.setUnit('km');
    expect(vm.targetDistance()).toBeCloseTo(80.5, 1);

    vm.setUnit('miles');
    expect(vm.targetDistance()).toBeCloseTo(50, 0);
  });

  it('should format upcoming stop duration without Xh 60m rollover', () => {
    const settings = TestBed.inject(SettingsService) as any;
    // 10 mi / (10.008 -> ~59.95 min -> rounds to 1h 00m, NOT 0h 60m!)
    settings.avgSpeedMph.set(10.005);
    vm.currentMile.set(0);
    const stops = vm.upcomingStops();
    expect(stops.length).toBe(1);
    expect(stops[0].timeFormatted).not.toContain('60m');
    expect(stops[0].timeFormatted).toBe('1h 00m');
  });

  it('should copy shopping list via ClipboardHapticsService', async () => {
    const ok = await vm.copyShoppingList();
    expect(ok).toBe(true);
    expect(clipboardMock.copyText).toHaveBeenCalled();
  });

  it('should expose inline validation error when saving recipe with empty name', () => {
    vm.openAddModal();
    vm.formName.set('   ');
    expect(vm.saveNewCustomRecipe()).toBe(false);
    expect(vm.formValidationError()).toBe('Please enter a recipe name');
  });

  it('should support dietary filters, metric unit system copy, itinerary builder, and pack-weight toggle', async () => {
    vm.toggleDietaryFilter('vegan');
    expect(vm.dietaryFilters()).toEqual(['vegan']);
    vm.toggleDietaryFilter('vegan');
    expect(vm.dietaryFilters()).toEqual([]);

    vm.setIngredientUnitSystem('metric');
    expect(vm.ingredientUnitSystem()).toBe('metric');

    vm.addItineraryLeg();
    expect(vm.itineraryLegs().length).toBe(2);
    expect(vm.multiStopItinerary().legs.length).toBe(2);
    const firstId = vm.itineraryLegs()[0].id;
    vm.removeItineraryLeg(firstId);
    expect(vm.itineraryLegs().length).toBe(1);

    vm.setPackWeightFeedbackEnabled(true);
    expect(vm.packWeightFeedbackEnabled()).toBe(true);
    expect(vm.estimatedConsumableMassKg()).toBeGreaterThanOrEqual(0);
  });
});
