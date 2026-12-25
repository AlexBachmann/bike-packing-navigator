import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { DistanceUnit } from '../../data/models/settings.model';
import { MAJOR_MILESTONES, Milestone } from '../../data/models/waypoint.model';
import { KM_PER_MILE } from '../../data/math/units';
import { AppShellViewModel } from '../../features/app-shell/app-shell.viewmodel';

@Component({
  selector: 'app-milestone-jump',
  standalone: true,
  templateUrl: './milestone-jump.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block'
  }
})
export class MilestoneJumpComponent {
  private readonly shellVm = inject(AppShellViewModel);

  readonly unit = input<DistanceUnit>('miles');
  readonly customMilestones = input<Milestone[] | null>(null, { alias: 'milestones' });

  readonly milestones = computed<Milestone[]>(() => {
    const inputM = this.customMilestones();
    if (inputM && inputM.length > 0) return inputM;
    const vmMilestones = this.shellVm.majorMilestones();
    if (vmMilestones && vmMilestones.length > 0) return vmMilestones;
    return MAJOR_MILESTONES;
  });

  readonly jumpToMilestone = output<number>();
  readonly simulateGps = output<{ lat: number; lon: number }>();

  formatMilestoneKm(mile: number): string {
    return (mile * KM_PER_MILE).toFixed(0);
  }

  formatNextDistance(km: number): string {
    if (this.unit() === 'miles') {
      return `${(km / KM_PER_MILE).toFixed(1)} mi to next`;
    }
    return `${km.toFixed(1)} km to next`;
  }

  onMilestoneClick(mile: number): void {
    this.jumpToMilestone.emit(mile);
  }

  onSimulateGps(lat: number, lon: number): void {
    this.simulateGps.emit({ lat, lon });
  }
}
