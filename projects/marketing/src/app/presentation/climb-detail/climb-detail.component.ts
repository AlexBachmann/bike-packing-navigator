import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { formatDurationCompact, formatDurationHoursMinutes } from '../../data';
import { ClimbDetailViewModel } from '../../features';
import { AtlasMapComponent } from '../shared/atlas-map.component';
import { ClimbProfileChartComponent } from '../shared/climb-profile-chart.component';
import { PaginationComponent } from '../shared/pagination.component';

@Component({
  selector: 'app-climb-detail',
  standalone: true,
  imports: [
    RouterLink,
    DecimalPipe,
    AtlasMapComponent,
    ClimbProfileChartComponent,
    PaginationComponent,
  ],
  providers: [ClimbDetailViewModel],
  templateUrl: './climb-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClimbDetailComponent implements OnInit {
  private readonly activatedRoute = inject(ActivatedRoute);
  readonly vm = inject(ClimbDetailViewModel);

  readonly formatDuration = formatDurationCompact;
  readonly formatHm = formatDurationHoursMinutes;

  ngOnInit(): void {
    this.activatedRoute.paramMap.subscribe((params) => {
      const routeSlug = params.get('routeSlug');
      const climbSlug = params.get('climbSlug');
      if (routeSlug && climbSlug) {
        void this.vm.load(routeSlug, climbSlug);
      }
    });
  }

  rankBadgeClass(rank: number): string {
    if (rank === 1) return 'bg-amber-400/20 text-amber-300 border-amber-400/50';
    if (rank === 2) return 'bg-slate-300/20 text-slate-200 border-slate-300/40';
    if (rank === 3) return 'bg-orange-400/20 text-orange-300 border-orange-400/40';
    return 'bg-slate-900 text-slate-400 border-slate-800';
  }

  categoryBadgeClass(category: string): string {
    switch (category) {
      case 'HC':
        return 'bg-rose-500/15 text-rose-400 border-rose-500/40';
      case 'Cat 1':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
      case 'Cat 2':
        return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40';
      default:
        return 'bg-slate-800 text-slate-300 border-slate-700';
    }
  }

  barHeightPct(val: number): number {
    return Math.max(6, Math.round((val / this.vm.histogramMax()) * 100));
  }
}
