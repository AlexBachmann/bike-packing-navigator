import { RenderMode, ServerRoute } from '@angular/ssr';
import { ATLAS_PRERENDER_PARAMS } from '../data/datasets/atlas-manifest.generated';

export const serverRoutes: ServerRoute[] = [
  {
    path: 'routes/:routeSlug',
    renderMode: RenderMode.Prerender,
    async getPrerenderParams() {
      return ATLAS_PRERENDER_PARAMS.routes.map((routeSlug) => ({ routeSlug }));
    },
  },
  {
    path: 'routes/:routeSlug/climbs/:climbSlug',
    renderMode: RenderMode.Prerender,
    async getPrerenderParams() {
      return ATLAS_PRERENDER_PARAMS.climbs.map(({ routeSlug, climbSlug }) => ({
        routeSlug,
        climbSlug,
      }));
    },
  },
  {
    path: 'routes/:routeSlug/towns/:townSlug',
    renderMode: RenderMode.Prerender,
    async getPrerenderParams() {
      return ATLAS_PRERENDER_PARAMS.towns.map(({ routeSlug, townSlug }) => ({
        routeSlug,
        townSlug,
      }));
    },
  },
  {
    path: '**',
    renderMode: RenderMode.Prerender,
  },
];
