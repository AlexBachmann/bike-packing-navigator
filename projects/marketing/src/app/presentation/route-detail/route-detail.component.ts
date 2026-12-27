import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { formatDurationCompact } from '../../data';
import { ClimbCategoryFilter, RouteDetailViewModel } from '../../features';
import { AtlasMapComponent } from '../shared/atlas-map.component';
import { ClimbProfileChartComponent } from '../shared/climb-profile-chart.component';
import { PaginationComponent } from '../shared/pagination.component';

@Component({
  selector: 'app-route-detail',
  standalone: true,
  imports: [RouterLink, DecimalPipe, AtlasMapComponent, ClimbProfileChartComponent, PaginationComponent],
  providers: [RouteDetailViewModel],
  templateUrl: './route-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RouteDetailComponent implements OnInit {
  private readonly activatedRoute = inject(ActivatedRoute);
  readonly vm = inject(RouteDetailViewModel);

  readonly categoryFilters: readonly { key: ClimbCategoryFilter; label: string }[] = [
    { key: 'iconic', label: 'Iconic' },
    { key: 'all', label: 'All' },
    { key: 'HC', label: 'HC' },
    { key: 'Cat 1', label: 'Cat 1' },
    { key: 'Cat 2', label: 'Cat 2' },
    { key: 'Cat 3', label: 'Cat 3' },
    { key: 'Cat 4', label: 'Cat 4' },
  ];

  readonly formatDuration = formatDurationCompact;

  ngOnInit(): void {
    this.activatedRoute.paramMap.subscribe((params) => {
      const slug = params.get('routeSlug') || this.activatedRoute.snapshot.data['routeSlug'];
      if (slug) {
        void this.vm.load(slug);
      }
    });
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
}
