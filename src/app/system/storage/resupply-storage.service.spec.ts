import { TestBed } from '@angular/core/testing';
import { ResupplyStorageService } from './resupply-storage.service';
import { RESUPPLY_STORAGE_KEY } from '../../data/models/resupply.model';

describe('system ResupplyStorageService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('keeps custom recipe deletion immutable and clears isDeleted on resetRecipeToDefault', () => {
    const service = TestBed.inject(ResupplyStorageService);
    const { recipe } = service.saveCustomRecipe({
      name: 'Trail Oats',
      description: 'Warm oats',
      servings: 1,
      nutrients: { calories: 400, carbs: 60, protein: 12, fat: 10, sodium: 200, fluids: 250 },
      ingredients: [{ name: 'Oats', quantity: 100, unit: 'g', department: 'Snacks/Candy' }]
    });

    service.deleteRecipe(recipe.id);
    expect(service.isRecipeDeleted(recipe.id)).toBe(true);
    expect(service.recipes().some((r) => r.id === recipe.id)).toBe(false);

    service.resetRecipeToDefault(recipe.id);
    expect(service.isRecipeDeleted(recipe.id)).toBe(false);
    expect(service.recipes().some((r) => r.id === recipe.id)).toBe(true);
  });

  it('rejects invalid custom recipes missing non-empty id/name and recovers missing ingredients', () => {
    localStorage.setItem(
      RESUPPLY_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        selectedQuantities: {},
        enabledStates: {},
        modifiedDefaults: {},
        customRecipes: [
          { id: '', name: 'No Id', nutrients: {}, ingredients: [] },
          { id: 'no-name', name: '   ', nutrients: {}, ingredients: [] },
          { id: 'valid-1', name: 'Valid Bar', nutrients: { calories: 250 } }
        ],
        scheduleConfig: {}
      })
    );

    const service = TestBed.inject(ResupplyStorageService);
    expect(service.recipes().some((r) => r.id === 'no-name')).toBe(false);
    const valid = service.recipes().find((r) => r.id === 'valid-1');
    expect(valid).toBeDefined();
    expect(valid?.ingredients).toEqual([]);
  });

  it('auto-renames custom recipes colliding with a default ID while preserving substring', () => {
    const service = TestBed.inject(ResupplyStorageService);
    const { recipe } = service.saveCustomRecipe({
      id: 'tuna-sandwich',
      name: 'Custom Tuna',
      description: 'My tuna',
      servings: 1,
      nutrients: { calories: 400, carbs: 30, protein: 28, fat: 15, sodium: 600, fluids: 40 },
      ingredients: []
    });

    expect(recipe.id).not.toBe('tuna-sandwich');
    expect(recipe.id).toContain('tuna-sandwich');
  });
});
