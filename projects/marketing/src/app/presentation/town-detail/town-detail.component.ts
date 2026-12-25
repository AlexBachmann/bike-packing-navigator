import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AtlasPlaceGroup } from '../../data';
import { TownDetailViewModel } from '../../features';
import { AtlasMapComponent } from '../shared/atlas-map.component';
import { PaginationComponent } from '../shared/pagination.component';

@Component({
  selector: 'app-town-detail',
  standalone: true,
  imports: [RouterLink, AtlasMapComponent, PaginationComponent],
  providers: [TownDetailViewModel],
  templateUrl: './town-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TownDetailComponent implements OnInit {
  private readonly activatedRoute = inject(ActivatedRoute);
  readonly vm = inject(TownDetailViewModel);

  ngOnInit(): void {
    this.activatedRoute.paramMap.subscribe((params) => {
      const routeSlug = params.get('routeSlug');
      const townSlug = params.get('townSlug');
      if (routeSlug && townSlug) {
        void this.vm.load(routeSlug, townSlug);
      }
    });
  }

  groupBadgeClass(group: AtlasPlaceGroup): string {
    switch (group) {
      case 'grocery':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
      case 'lodging':
        return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40';
      case 'campground':
        return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
      case 'bike_shop':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
      case 'water':
        return 'bg-blue-500/15 text-blue-300 border-blue-500/40';
      default:
        return 'bg-slate-800 text-slate-300 border-slate-700';
    }
  }
}
