import { ChangeDetectionStrategy, Component, effect, input, output, signal } from '@angular/core';
import { GroceryDepartment, Ingredient, Recipe, RecipeCategory } from '../../data/models/resupply.model';
import { ResupplyRecipeFormPayload } from '../../features/resupply-planner/resupply-planner.viewmodel';

export type RecipeFormData = ResupplyRecipeFormPayload;

@Component({
  selector: 'app-resupply-recipe-form-modal',
  standalone: true,
  template: `
    @if (isOpen()) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="mode() === 'edit' ? 'Edit Recipe' : 'Add Recipe'"
        (keydown.escape)="cancel.emit()"
      >
        <div
          class="max-w-lg w-full max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-4 sm:p-6 space-y-4"
        >
          <div class="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3
              class="font-black text-sm uppercase tracking-wider text-slate-200 flex items-center gap-2"
            >
              <span aria-hidden="true">{{ mode() === 'edit' ? '✏️' : '➕' }}</span>
              <span>{{ mode() === 'edit' ? 'Edit Recipe' : 'Add Recipe' }}</span>
            </h3>
            <button
              type="button"
              (click)="cancel.emit()"
              class="w-7 h-7 flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition cursor-pointer"
              title="Close modal"
              aria-label="Close modal"
            >
              ✕
            </button>
          </div>

          <div class="space-y-3 text-xs">
            <div>
              <label for="recipe-form-name" class="block font-bold text-slate-400 mb-1">
                Recipe Name *
              </label>
              <input
                id="recipe-form-name"
                type="text"
                placeholder="e.g. Trail Mix Power Bomb"
                [value]="name()"
                (input)="onNameInput($any($event.target).value)"
                class="w-full bg-slate-950 border rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-emerald-500"
                [class]="localError() ? 'border-rose-500' : 'border-slate-700'"
              />
              @if (localError()) {
                <p
                  role="alert"
                  class="text-[11px] text-rose-400 mt-1"
                  data-testid="recipe-name-error"
                >
                  {{ localError() }}
                </p>
              }
            </div>

            <div>
              <label for="recipe-form-desc" class="block font-bold text-slate-400 mb-1">
                Description
              </label>
              <input
                id="recipe-form-desc"
                type="text"
                placeholder="Short description of recipe"
                [value]="description()"
                (input)="description.set($any($event.target).value)"
                class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div>
                <label for="recipe-form-category" class="block font-bold text-slate-400 mb-1">
                  Category
                </label>
                <select
                  id="recipe-form-category"
                  [value]="category()"
                  (change)="category.set($any($event.target).value)"
                  class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-emerald-500"
                >
                  <option value="meal">Meal</option>
                  <option value="snack">Snack</option>
                  <option value="drink">Drink</option>
                  <option value="quick_bite">Quick Bite</option>
                </select>
              </div>
              <div>
                <label for="recipe-form-servings" class="block font-bold text-slate-400 mb-1">
                  Servings
                </label>
                <input
                  id="recipe-form-servings"
                  type="number"
                  min="1"
                  [value]="servings()"
                  (input)="servings.set(clampMin($any($event.target).value, 1))"
                  class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-slate-200 font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div class="border-t border-slate-800 pt-3">
              <span
                class="block font-bold text-slate-300 uppercase tracking-wider text-[11px] mb-2"
              >
                Nutritional Profile (per serving)
              </span>
              <div class="grid grid-cols-3 gap-2">
                <div>
                  <label for="recipe-form-cal" class="text-[10px] text-slate-400">
                    Calories (kcal)
                  </label>
                  <input
                    id="recipe-form-cal"
                    type="number"
                    min="0"
                    [value]="calories()"
                    (input)="calories.set(clampMin($any($event.target).value, 0))"
                    class="w-full bg-slate-950 border border-slate-700 rounded-lg p-1.5 text-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label for="recipe-form-carbs" class="text-[10px] text-slate-400">
                    Carbs (g)
                  </label>
                  <input
                    id="recipe-form-carbs"
                    type="number"
                    min="0"
                    [value]="carbs()"
                    (input)="carbs.set(clampMin($any($event.target).value, 0))"
                    class="w-full bg-slate-950 border border-slate-700 rounded-lg p-1.5 text-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label for="recipe-form-protein" class="text-[10px] text-slate-400">
                    Protein (g)
                  </label>
                  <input
                    id="recipe-form-protein"
                    type="number"
                    min="0"
                    [value]="protein()"
                    (input)="protein.set(clampMin($any($event.target).value, 0))"
                    class="w-full bg-slate-950 border border-slate-700 rounded-lg p-1.5 text-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label for="recipe-form-fat" class="text-[10px] text-slate-400">Fat (g)</label>
                  <input
                    id="recipe-form-fat"
                    type="number"
                    min="0"
                    [value]="fat()"
                    (input)="fat.set(clampMin($any($event.target).value, 0))"
                    class="w-full bg-slate-950 border border-slate-700 rounded-lg p-1.5 text-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label for="recipe-form-sodium" class="text-[10px] text-slate-400">
                    Sodium (mg)
                  </label>
                  <input
                    id="recipe-form-sodium"
                    type="number"
                    min="0"
                    [value]="sodium()"
                    (input)="sodium.set(clampMin($any($event.target).value, 0))"
                    class="w-full bg-slate-950 border border-slate-700 rounded-lg p-1.5 text-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label for="recipe-form-fluids" class="text-[10px] text-slate-400">
                    Fluids (ml)
                  </label>
                  <input
                    id="recipe-form-fluids"
                    type="number"
                    min="0"
                    [value]="fluids()"
                    (input)="fluids.set(clampMin($any($event.target).value, 0))"
                    class="w-full bg-slate-950 border border-slate-700 rounded-lg p-1.5 text-slate-200 font-mono"
                  />
                </div>
              </div>
            </div>

            <div class="border-t border-slate-800 pt-3">
              <div class="flex items-center justify-between mb-2">
                <span class="block font-bold text-slate-300 uppercase tracking-wider text-[11px]">
                  Ingredients
                </span>
                <button
                  type="button"
                  (click)="onAddIngredient()"
                  class="text-[10px] font-bold px-2 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30 transition cursor-pointer flex items-center gap-1"
                  data-testid="edit-add-ingredient-btn"
                >
                  <span aria-hidden="true">+</span>
                  <span>Add Item</span>
                </button>
              </div>

              <div class="space-y-2 max-h-48 overflow-y-auto pr-1" data-testid="edit-ingredients-list">
                @for (ing of ingredients(); track $index) {
                  <div
                    class="grid grid-cols-12 gap-1.5 items-center bg-slate-950/60 p-2 rounded-lg border border-slate-800"
                    data-testid="edit-ingredient-row"
                  >
                    <div class="col-span-4">
                      <input
                        type="text"
                        placeholder="Item name"
                        [value]="ing.name"
                        (input)="updateIngredient($index, { name: $any($event.target).value })"
                        class="w-full bg-slate-900 border border-slate-700 rounded p-1 text-slate-200 text-xs focus:outline-none focus:border-emerald-500"
                        aria-label="Ingredient name"
                      />
                    </div>
                    <div class="col-span-2">
                      <input
                        type="number"
                        placeholder="Qty"
                        min="0.1"
                        step="any"
                        [value]="ing.quantity"
                        (input)="
                          updateIngredient($index, {
                            quantity: clampMin($any($event.target).value, 0.1),
                          })
                        "
                        class="w-full bg-slate-900 border border-slate-700 rounded p-1 text-slate-200 text-xs font-mono focus:outline-none focus:border-emerald-500"
                        aria-label="Ingredient quantity"
                      />
                    </div>
                    <div class="col-span-2">
                      <input
                        type="text"
                        placeholder="Unit"
                        [value]="ing.unit"
                        (input)="updateIngredient($index, { unit: $any($event.target).value })"
                        class="w-full bg-slate-900 border border-slate-700 rounded p-1 text-slate-200 text-xs focus:outline-none focus:border-emerald-500"
                        aria-label="Ingredient unit"
                      />
                    </div>
                    <div class="col-span-3">
                      <select
                        [value]="ing.department"
                        (change)="
                          updateIngredient($index, { department: $any($event.target).value })
                        "
                        class="w-full bg-slate-900 border border-slate-700 rounded p-1 text-slate-200 text-xs focus:outline-none focus:border-emerald-500"
                        aria-label="Ingredient department"
                      >
                        @for (dept of departments(); track dept) {
                          <option [value]="dept">{{ dept }}</option>
                        }
                      </select>
                    </div>
                    <div class="col-span-1 text-center">
                      <button
                        type="button"
                        (click)="onRemoveIngredient($index)"
                        class="text-rose-400 hover:text-rose-300 font-bold p-1 rounded transition cursor-pointer"
                        title="Remove ingredient"
                        aria-label="Remove ingredient"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                }
                @if (ingredients().length === 0) {
                  <div class="text-center py-3 text-slate-500 italic text-xs">
                    No ingredients added yet. Click "+ Add Item" to add one.
                  </div>
                }
              </div>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
            <button
              type="button"
              (click)="cancel.emit()"
              class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submit()"
              class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md transition active:scale-95 cursor-pointer"
            >
              {{ mode() === 'edit' ? 'Save Changes' : 'Add Recipe' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class ResupplyRecipeFormModalComponent {
  readonly isOpen = input.required<boolean>();
  readonly mode = input<'add' | 'edit'>('add');
  readonly recipe = input<Recipe | null>(null);
  readonly departments = input<GroceryDepartment[]>([]);
  readonly validationError = input<string | null>(null);

  // Internal local draft state — single source of truth, never double-mutates parent signals
  readonly name = signal<string>('');
  readonly description = signal<string>('');
  readonly category = signal<RecipeCategory>('meal');
  readonly servings = signal<number>(1);
  readonly calories = signal<number>(500);
  readonly carbs = signal<number>(60);
  readonly protein = signal<number>(20);
  readonly fat = signal<number>(15);
  readonly sodium = signal<number>(500);
  readonly fluids = signal<number>(0);
  readonly ingredients = signal<Ingredient[]>([]);
  readonly localError = signal<string | null>(null);

  readonly save = output<RecipeFormData>();
  readonly cancel = output<void>();

  private initializedKey: string | null = null;

  constructor() {
    effect(() => {
      const open = this.isOpen();
      const m = this.mode();
      const r = this.recipe();
      const err = this.validationError();
      if (err) {
        this.localError.set(err);
      }

      if (!open) {
        this.initializedKey = null;
        return;
      }

      // Initialize draft once per open/recipe-id transition so parent object re-references
      // never wipe in-progress edits mid-form.
      const key = `${m}:${r?.id ?? 'new'}`;
      if (this.initializedKey === key) return;
      this.initializedKey = key;
      this.localError.set(err);

      if (m === 'edit' && r) {
        this.name.set(r.name);
        this.description.set(r.description);
        this.category.set(r.category || 'meal');
        this.servings.set(r.servings || 1);
        this.calories.set(r.nutrients.calories || 0);
        this.carbs.set(r.nutrients.carbs || 0);
        this.protein.set(r.nutrients.protein || 0);
        this.fat.set(r.nutrients.fat || 0);
        this.sodium.set(r.nutrients.sodium || 0);
        this.fluids.set(r.nutrients.fluids || 0);
        this.ingredients.set((r.ingredients || []).map((i) => ({ ...i })));
      } else {
        this.name.set('');
        this.description.set('');
        this.category.set('meal');
        this.servings.set(1);
        this.calories.set(500);
        this.carbs.set(60);
        this.protein.set(20);
        this.fat.set(15);
        this.sodium.set(500);
        this.fluids.set(0);
        this.ingredients.set([
          { name: '', quantity: 1, unit: 'item', department: 'Snacks/Candy' },
        ]);
      }
    });
  }

  onNameInput(value: string): void {
    this.name.set(value);
    if (value.trim().length > 0 && this.localError()) {
      this.localError.set(null);
    }
  }

  clampMin(raw: string | number, min: number): number {
    const num = Number(raw);
    return Number.isFinite(num) ? Math.max(min, num) : min;
  }

  onAddIngredient(): void {
    this.ingredients.update((items) => [
      ...items,
      { name: '', quantity: 1, unit: 'item', department: 'Snacks/Candy' },
    ]);
  }

  onRemoveIngredient(index: number): void {
    this.ingredients.update((items) => items.filter((_, i) => i !== index));
  }

  /** Immutable per-index update — never mutates existing ingredient objects in place. */
  updateIngredient(index: number, patch: Partial<Ingredient>): void {
    this.ingredients.update((items) =>
      items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  submit(): void {
    const trimmedName = this.name().trim();
    if (!trimmedName) {
      this.localError.set('Please enter a recipe name');
      return;
    }

    this.localError.set(null);
    this.save.emit({
      name: trimmedName,
      description: this.description().trim(),
      category: this.category(),
      servings: Math.max(1, this.clampMin(this.servings(), 1)),
      nutrients: {
        calories: this.clampMin(this.calories(), 0),
        carbs: this.clampMin(this.carbs(), 0),
        protein: this.clampMin(this.protein(), 0),
        fat: this.clampMin(this.fat(), 0),
        sodium: this.clampMin(this.sodium(), 0),
        fluids: this.clampMin(this.fluids(), 0),
      },
      ingredients: this.ingredients().map((ing) => ({
        ...ing,
        name: ing.name.trim(),
        quantity: this.clampMin(ing.quantity, 0.1),
        unit: (ing.unit || 'item').trim(),
      })),
    });
  }
}
