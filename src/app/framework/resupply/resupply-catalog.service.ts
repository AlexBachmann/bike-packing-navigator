import { Injectable, Signal, WritableSignal, inject } from '@angular/core';
import {
  DayScheduleConfig,
  NutrientProfile,
  Recipe,
  RecipeCategory,
  SelectedRecipeItem,
} from '../../data/models/resupply.model';
import { ResupplyStorageService } from '../../system/storage/resupply-storage.service';
import { ResupplySelectionService } from './resupply-selection.service';

@Injectable({
  providedIn: 'root',
})
export class ResupplyCatalogService {
  private readonly storage = inject(ResupplyStorageService);
  private readonly selection = inject(ResupplySelectionService);

  readonly recipes: Signal<Recipe[]> = this.storage.recipes;
  readonly selectedItems: WritableSignal<SelectedRecipeItem[]> = this.selection.selectedItems;
  readonly safetyBufferPercent: WritableSignal<number> = this.selection.safetyBufferPercent;
  readonly userCalorieAdjustment: WritableSignal<number> = this.selection.userCalorieAdjustment;
  readonly favoriteRecipeIds: WritableSignal<string[]> = this.selection.favoriteRecipeIds;
  readonly scheduleConfig: WritableSignal<Partial<DayScheduleConfig>> =
    this.selection.scheduleConfig;
  readonly activeNutrients: Signal<NutrientProfile> = this.selection.activeNutrients;
  readonly selectedRecipes: Signal<Recipe[]> = this.selection.selectedRecipes;
  readonly recipeQuantities: Signal<Record<string, number>> = this.selection.recipeQuantities;
  readonly favoriteRecipes: Signal<string[]> = this.selection.favoriteRecipes;

  toggleRecipe(id: string, enabled?: boolean): void {
    this.selection.toggleRecipe(id, enabled);
  }

  setQuantity(id: string, quantity: number): void {
    this.selection.setQuantity(id, quantity);
  }

  adjustQuantity(id: string, delta: number): void {
    this.selection.adjustQuantity(id, delta);
  }

  saveCustomRecipe(recipeData: Omit<Recipe, 'id'> & { id?: string }): Recipe {
    const { recipe, isNew } = this.storage.saveCustomRecipe(recipeData);
    this.selection.syncSelectedItems(this.storage.recipes(), isNew ? recipe.id : undefined);
    this.storage.saveState(this.selection.getSnapshot());
    return recipe;
  }

  updateRecipe(id: string, updates: Partial<Recipe>): void {
    this.storage.updateRecipe(id, updates);
    this.selection.syncSelectedItems(this.storage.recipes());
    this.storage.saveState(this.selection.getSnapshot());
  }

  deleteRecipe(id: string): void {
    this.selection.clearRecipeSelection(id);
    this.storage.deleteRecipe(id);
    this.selection.syncSelectedItems(this.storage.recipes());
    this.storage.saveState(this.selection.getSnapshot());
  }

  deleteCustomRecipe(id: string): void {
    this.deleteRecipe(id);
  }

  isRecipeDeleted(id: string): boolean {
    return this.storage.isRecipeDeleted(id);
  }

  isFavorite(id: string): boolean {
    return this.selection.isFavorite(id);
  }

  toggleFavorite(id: string): void {
    this.selection.toggleFavorite(id);
  }

  resetQuantities(category?: 'all' | RecipeCategory | 'custom' | string): void {
    this.selection.resetQuantities(category);
  }

  resetRecipeToDefault(id: string): void {
    this.storage.resetRecipeToDefault(id);
    this.selection.syncSelectedItems(this.storage.recipes());
    this.storage.saveState(this.selection.getSnapshot());
  }

  resetAllToDefault(): void {
    this.storage.resetAllToDefault();
    this.selection.resetAll(this.storage.recipes());
  }

  adjustSafetyBufferPercent(delta: number): void {
    this.selection.adjustSafetyBufferPercent(delta);
  }

  setSafetyBufferPercent(percent: number): void {
    this.selection.setSafetyBufferPercent(percent);
  }

  adjustUserCalories(delta: number): void {
    this.selection.adjustUserCalories(delta);
  }

  setUserCalorieAdjustment(calories: number): void {
    this.selection.setUserCalorieAdjustment(calories);
  }

  updateScheduleConfig(config: Partial<DayScheduleConfig>): void {
    this.selection.updateScheduleConfig(config);
  }
}
