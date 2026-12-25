import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HomeViewModel } from '../../features';
import { RouteSparklineComponent } from '../shared/route-sparkline.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink, DecimalPipe, RouteSparklineComponent],
  providers: [HomeViewModel],
  templateUrl: './home.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeComponent implements OnInit {
  readonly vm = inject(HomeViewModel);

  ngOnInit(): void {
    this.vm.applySeo();
    void this.vm.loadAtlasIndex();
  }

  metricToneClass(tone: 'emerald' | 'cyan' | 'amber' | 'rose'): string {
    switch (tone) {
      case 'cyan':
        return 'text-cyan-400';
      case 'amber':
        return 'text-amber-300';
      case 'rose':
        return 'text-rose-400';
      default:
        return 'text-emerald-400';
    }
  }
}
