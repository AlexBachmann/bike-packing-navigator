import { Routes } from '@angular/router';
import { FEATURE_SLUGS } from '../data';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./home/home.component').then((m) => m.HomeComponent),
  },
  ...FEATURE_SLUGS.map((slug) => ({
    path: `features/${slug}`,
    loadComponent: () =>
      import('./feature-detail/feature-detail.component').then((m) => m.FeatureDetailComponent),
    data: { slug },
  })),
  {
    path: '**',
    redirectTo: '',
  },
];
