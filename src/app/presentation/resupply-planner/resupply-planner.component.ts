import { ChangeDetectionStrategy, Component, effect, inject, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DistanceUnit } from '../../data/models/settings.model';
import { ResupplyPlannerViewModel } from '../../features/resupply-planner/resupply-planner.viewmodel';
import { PwaInstallModalComponent } from '../shared/pwa-install-modal.component';
import { ResupplyDistanceSelectorComponent } from './resupply-distance-selector.component';
import { ResupplyFulfillmentGaugesComponent } from './resupply-fulfillment-gauges.component';
import { ResupplyNutrientDemandsComponent } from './resupply-nutrient-demands.component';
import { ResupplyRecipeCardComponent } from './resupply-recipe-card.component';
import { ResupplyRecipeFormModalComponent } from './resupply-recipe-form-modal.component';
import { ResupplyShoppingListComponent } from './resupply-shopping-list.component';

@Component({
  selector: 'app-resupply-planner',
  standalone: true,
  imports: [
    FormsModule,
    PwaInstallModalComponent,
    ResupplyShoppingListComponent,
    ResupplyDistanceSelectorComponent,
    ResupplyNutrientDemandsComponent,
    ResupplyFulfillmentGaugesComponent,
    ResupplyRecipeCardComponent,
    ResupplyRecipeFormModalComponent,
  ],
  templateUrl: './resupply-planner.component.html',
  styleUrl: './resupply-planner.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class ResupplyPlannerComponent {
  // Root-scoped ViewModel preserves planner state across tab switches
  readonly vm = inject(ResupplyPlannerViewModel);

  readonly currentMile = input.required<number>();
  readonly unit = input<DistanceUnit>('miles');
  readonly selectMile = output<number>();

  constructor() {
    effect(() => {
      this.vm.currentMile.set(this.currentMile());
    });
    effect(() => {
      // Converts targetDistance when switching between 'miles' and 'km'
      this.vm.setUnit(this.unit());
    });
  }
}
