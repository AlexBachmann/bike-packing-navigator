import { NavLinkItem } from '../marketing.models';

export const HEADER_NAV_LINKS: readonly NavLinkItem[] = [
  { label: 'Routes', routerLink: '/', fragment: 'routes' },
  { label: 'Tour Divide', routerLink: '/routes/tour-divide' },
  { label: 'Climbs', routerLink: '/routes/tour-divide/climbs/crossing-creek-pass-koko-claims' },
  { label: 'Towns', routerLink: '/routes/tour-divide/towns/fernie' },
  { label: 'Physics ETA', routerLink: '/features/eta-modeling' },
  { label: 'Resupply', routerLink: '/features/resupply-nutrition' },
  { label: 'Offline Maps', routerLink: '/features/offline-mapping' },
];

export const MOBILE_NAV_LINKS: readonly NavLinkItem[] = [
  { label: 'Overview & Route Atlas', routerLink: '/' },
  { label: 'Tour Divide Route Atlas', routerLink: '/routes/tour-divide' },
  { label: 'Koko Claims Climb Ranking', routerLink: '/routes/tour-divide/climbs/crossing-creek-pass-koko-claims' },
  { label: 'Fernie Resupply Hub', routerLink: '/routes/tour-divide/towns/fernie' },
  { label: '1. Physics-Based ETA Modeling', routerLink: '/features/eta-modeling' },
  { label: '2. Predictive Trail Weather & Hazards', routerLink: '/features/weather-hazards' },
  { label: '3. Resupply & Nutrition Engine', routerLink: '/features/resupply-nutrition' },
  { label: '4. 4-Tier Water & Waypoint Intelligence', routerLink: '/features/waypoint-water' },
  { label: '5. Climb & Pass Analytics', routerLink: '/features/climb-analytics' },
  { label: '6. Offline Vector Maps', routerLink: '/features/offline-mapping' },
  { label: '7. Open Source & Privacy-First Trust', routerLink: '/features/open-source' },
];

export const FOOTER_TRAIL_LINKS: readonly NavLinkItem[] = [
  { label: 'Tour Divide Route Atlas', routerLink: '/routes/tour-divide' },
  { label: 'Physics ETA Modeling', routerLink: '/features/eta-modeling' },
  { label: 'Predictive Trajectory Weather', routerLink: '/features/weather-hazards' },
  { label: 'Metabolic Resupply & Nutrition', routerLink: '/features/resupply-nutrition' },
  { label: '4-Tier Water & Proximity Alerts', routerLink: '/features/waypoint-water' },
];

export const FOOTER_CARTOGRAPHY_LINKS: readonly NavLinkItem[] = [
  { label: 'Climb & Pass Analytics', routerLink: '/features/climb-analytics' },
  { label: 'Offline Vector Maps & Live HUD', routerLink: '/features/offline-mapping' },
  { label: 'Privacy & Opt-Out Analytics Pledge', routerLink: '/features/open-source' },
];
