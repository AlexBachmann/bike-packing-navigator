import { Routes } from '@angular/router';
import { FEATURE_SLUGS } from '../data';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'routes/:routeSlug',
    loadComponent: () =>
      import('./route-detail/route-detail.component').then((m) => m.RouteDetailComponent),
  },
  {
    path: 'routes/:routeSlug/climbs/:climbSlug',
    loadComponent: () =>
      import('./climb-detail/climb-detail.component').then((m) => m.ClimbDetailComponent),
  },
  {
    path: 'routes/:routeSlug/towns/:townSlug',
    loadComponent: () =>
      import('./town-detail/town-detail.component').then((m) => m.TownDetailComponent),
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
