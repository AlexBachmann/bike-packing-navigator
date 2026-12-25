import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FeaturePillarDetail } from '../../data';
import { FeatureDetailViewModel } from '../../features';

@Component({
  selector: 'app-feature-detail',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './feature-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeatureDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  readonly vm = inject(FeatureDetailViewModel);

  readonly detail = signal<FeaturePillarDetail | null>(null);

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const slug = params.get('slug') ?? this.route.snapshot.data['slug'];
        const resolved = this.vm.resolveDetail(slug);
        this.detail.set(resolved);
        this.vm.applySeo(resolved);
      });
  }
}
