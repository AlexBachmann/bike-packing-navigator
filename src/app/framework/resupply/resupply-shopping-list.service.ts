import { Injectable } from '@angular/core';
import {
  AggregatedGroceryItem,
  DepartmentGroup,
  GroceryDepartment,
  SelectedRecipeItem,
} from '../../data/models/resupply.model';

export const DEPARTMENT_ORDER: readonly GroceryDepartment[] = [
  'Produce',
  'Bakery',
  'Canned/Protein',
  'Snacks/Candy',
  'Beverages',
  'Dairy',
  'Prepared/Deli',
];

export const DEPARTMENT_ICONS: Record<GroceryDepartment, string> = {
  Produce: '🥬',
  Bakery: '🍞',
  'Canned/Protein': '🥫',
  'Snacks/Candy': '🍫',
  Beverages: '🥤',
  Dairy: '🧀',
  'Prepared/Deli': '🥪',
};

function convertIngredientUnit(
  quantity: number,
  unit: string,
  unitSystem: 'imperial' | 'metric',
): { quantity: number; unit: string } {
  if (unitSystem !== 'metric') {
    return { quantity, unit };
  }
  const lower = (unit || '').toLowerCase().trim();
  if (lower === 'oz' || lower === 'ounce' || lower === 'ounces') {
    return { quantity: Math.round(quantity * 28.3495), unit: 'g' };
  }
  if (lower === 'lb' || lower === 'lbs' || lower === 'pound' || lower === 'pounds') {
    return { quantity: Math.round(quantity * 453.592), unit: 'g' };
  }
  if (lower === 'fl oz') {
    return { quantity: Math.round(quantity * 29.5735), unit: 'ml' };
  }
  return { quantity, unit };
}

@Injectable({
  providedIn: 'root',
})
export class ResupplyShoppingListService {
  /**
   * Aggregates required ingredients across all enabled recipe selections.
   * Intentional contract: empty ingredient name/unit produces `id === '__'`.
   */
  aggregateIngredients(selectedItems: SelectedRecipeItem[]): AggregatedGroceryItem[] {
    const map = new Map<string, AggregatedGroceryItem>();
    if (!Array.isArray(selectedItems)) return [];

    for (const item of selectedItems) {
      if (!item || !item.enabled || item.quantity <= 0) continue;
      if (!item.recipe || !Array.isArray(item.recipe.ingredients)) continue;

      for (const ing of item.recipe.ingredients) {
        if (!ing) continue;
        const safeName = (ing.name || '').trim();
        const safeUnit = (ing.unit || '').trim();
        const key = `${safeName.toLowerCase()}__${safeUnit.toLowerCase()}`;
        const addedQty =
          item.quantity *
          (typeof ing.quantity === 'number' && Number.isFinite(ing.quantity) ? ing.quantity : 0);

        const existing = map.get(key);
        if (existing) {
          existing.totalQuantity = Math.round((existing.totalQuantity + addedQty) * 100) / 100;
        } else {
          map.set(key, {
            id: key,
            name: safeName,
            totalQuantity: Math.round(addedQty * 100) / 100,
            unit: safeUnit,
            department: ing.department || 'Produce',
            checked: false,
          });
        }
      }
    }

    return Array.from(map.values());
  }

  groupByDepartment(items: AggregatedGroceryItem[]): DepartmentGroup[] {
    const groups: DepartmentGroup[] = [];

    for (const dept of DEPARTMENT_ORDER) {
      const deptItems = items.filter((i) => i.department === dept);
      if (deptItems.length > 0) {
        deptItems.sort((a, b) => a.name.localeCompare(b.name));
        groups.push({
          department: dept,
          items: deptItems,
        });
      }
    }

    return groups;
  }

  /**
   * Formats aggregated department groups into clean plain text for clipboard export.
   * Intentional contract: preserves `'TOUR DIVIDE RESUPPLY SHOPPING LIST'` header for E2E specs.
   */
  formatPlainText(
    groups: DepartmentGroup[],
    unitSystem: 'imperial' | 'metric' = 'imperial',
  ): string {
    if (!groups || groups.length === 0) {
      return '🛒 TOUR DIVIDE RESUPPLY SHOPPING LIST\n(No items selected)';
    }

    const lines: string[] = ['🛒 TOUR DIVIDE RESUPPLY SHOPPING LIST', ''];

    for (const group of groups) {
      const icon = DEPARTMENT_ICONS[group.department] || '📦';
      lines.push(`[${icon} ${group.department.toUpperCase()}]`);

      for (const item of group.items) {
        const checkMark = item.checked ? '[x]' : '[ ]';
        const converted = convertIngredientUnit(item.totalQuantity, item.unit, unitSystem);
        lines.push(`${checkMark} ${converted.quantity} ${converted.unit} ${item.name}`);
      }

      lines.push('');
    }

    return lines.join('\n').trim();
  }
}
