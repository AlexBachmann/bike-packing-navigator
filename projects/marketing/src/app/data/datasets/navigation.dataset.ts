import { NavLinkItem } from '../marketing.models';

export const HEADER_NAV_LINKS: readonly NavLinkItem[] = [
  { label: 'Media Showcase', routerLink: '/', fragment: 'showcase' },
  { label: 'Survival Advantages', routerLink: '/', fragment: 'features' },
  { label: 'Physics ETA', routerLink: '/features/eta-modeling' },
  { label: 'Trail Weather', routerLink: '/features/weather-hazards' },
  { label: 'Resupply', routerLink: '/features/resupply-nutrition' },
  { label: 'Water', routerLink: '/features/waypoint-water' },
  { label: 'Climbs', routerLink: '/features/climb-analytics' },
  { label: 'Offline Maps', routerLink: '/features/offline-mapping' },
];

export const MOBILE_NAV_LINKS: readonly NavLinkItem[] = [
  { label: 'Overview & Live Cockpit', routerLink: '/' },
  { label: '1. Physics-Based ETA Modeling', routerLink: '/features/eta-modeling' },
  { label: '2. Predictive Trail Weather & Hazards', routerLink: '/features/weather-hazards' },
  { label: '3. Resupply & Nutrition Engine', routerLink: '/features/resupply-nutrition' },
  { label: '4. 4-Tier Water & Waypoint Intelligence', routerLink: '/features/waypoint-water' },
  { label: '5. Climb & Pass Analytics', routerLink: '/features/climb-analytics' },
  { label: '6. Offline Vector Maps', routerLink: '/features/offline-mapping' },
  { label: '7. Open Source & Zero Telemetry Trust', routerLink: '/features/open-source' },
];

export const FOOTER_TRAIL_LINKS: readonly NavLinkItem[] = [
  { label: 'Physics ETA Modeling', routerLink: '/features/eta-modeling' },
  { label: 'Predictive Trajectory Weather', routerLink: '/features/weather-hazards' },
  { label: 'Metabolic Resupply & Nutrition', routerLink: '/features/resupply-nutrition' },
  { label: '4-Tier Water & Proximity Alerts', routerLink: '/features/waypoint-water' },
];

export const FOOTER_CARTOGRAPHY_LINKS: readonly NavLinkItem[] = [
  { label: 'Climb & Pass Analytics', routerLink: '/features/climb-analytics' },
  { label: 'Offline Vector Maps & Live HUD', routerLink: '/features/offline-mapping' },
  { label: 'Zero Telemetry Privacy Pledge', routerLink: '/features/open-source' },
];
