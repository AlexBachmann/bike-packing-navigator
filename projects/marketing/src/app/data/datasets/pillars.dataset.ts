import { FeaturePillarItem } from '../marketing.models';

export const FEATURE_PILLARS: readonly FeaturePillarItem[] = [
  {
    id: 'eta-modeling',
    pillarNumber: 1,
    title: 'Physics-Based Dynamic ETA Modeling',
    badge: 'Loaded Cycling Physics',
    badgeColor: 'border-emerald-500/30 text-emerald-400 bg-emerald-950/40',
    formula:
      'Know your exact arrival time at remote towns before the single grocery store closes at 7 PM.',
    description:
      'Calculates real travel velocity over 500m-smoothed gradients using Newtonian power equilibrium, wind vectors, barometric air density ρ(h), wet-mud Crr, dynamic consumable mass depletion, heat derating, and multi-day fatigue drift.',
    deepDiveSpecs: [
      'Power equilibrium models your custom rider, loaded bike, gear, and depleting water/food mass',
      'Barometric air density ρ(h) & wet-mud Crr multipliers calibrate speed across altitude and rain',
      '500m smoothed gradients prevent false hike-a-bike triggers and integrate wind vector drag',
      'Multi-day fatigue drift & heat derating sharpen ETAs against real store closing hours',
    ],
    route: '/features/eta-modeling',
    iconSvg: 'M13 10V3L4 14h7v7l9-11h-7z',
  },
  {
    id: 'weather-hazards',
    pillarNumber: 2,
    title: 'Predictive Trail Weather & Hazard Intelligence',
    badge: 'Forward-Trajectory Forecasts',
    badgeColor: 'border-cyan-500/30 text-cyan-400 bg-cyan-950/40',
    formula:
      'Get warned of opposing 30 km/h headwinds and derailleur-snapping bentonite mud before you ride into them.',
    description:
      'Matches 7-day Open-Meteo forecasts along your projected trajectory with elevation lapse-rate correction and offline NOAA solar sunrise/sunset times for pass storms, soil-moisture mud, freezing levels, and gusts.',
    deepDiveSpecs: [
      '7-day trajectory matching forecasts wind gusts, apparent temp, humidity, and precip probability',
      'Soil-moisture clay mud alerts, freezing-level / snowfall warnings, and UV index exposure cues',
      'Elevation lapse-rate correction adjusts coarse valley forecasts to true summit altitude',
      'Offline NOAA solar ephemeris computes sunrise, sunset, and daylight remaining with zero signal',
    ],
    route: '/features/weather-hazards',
    iconSvg:
      'M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 00-9.78 2.096A4.001 4.001 0 003 15z',
  },
  {
    id: 'resupply-nutrition',
    pillarNumber: 3,
    title: 'Resupply & Nutrition Intelligence',
    badge: 'Power-Based Calorie Engine',
    badgeColor: 'border-amber-500/30 text-amber-400 bg-amber-950/40',
    formula:
      'Eliminate backcountry bonking with calorie targets tuned to your loaded rig weight and climbing meters.',
    description:
      'Eliminates remote bonking with personalized BMR demographics, weather-scaled hydration and sodium rates, GI carb-oxidation gauges, dietary-tagged recipes, and multi-stop resupply itineraries.',
    deepDiveSpecs: [
      'Personalized BMR (height, age, sex, body weight only) paired with heat-scaled fluid & sodium rates',
      'GI carb-oxidation gauge (g/hr) keeps fueling within gut tolerance during ultra-distance pushes',
      'Multi-stop itinerary chaining plus dietary tags (vegan, gluten-free, nut-free, dairy-free)',
      'Aisle-grouped grocery checklists with ETA opening_hours & CLOSED_TEMPORARILY checks',
    ],
    route: '/features/resupply-nutrition',
    iconSvg:
      'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z',
  },
  {
    id: 'waypoint-water',
    pillarNumber: 4,
    title: 'Enriched Waypoint & Water Intelligence',
    badge: '4-Tier Water Classification',
    badgeColor: 'border-blue-500/30 text-blue-400 bg-blue-950/40',
    formula:
      'Clear 4-tier water reliability and automatic alarms when dry stretches exceed 30 kilometers.',
    description:
      'Protects against dehydration and closed resupply stops through 4-tier water safety badges, opening_hours ETA checks, CLOSED_TEMPORARILY alerts, bailout town lookup, and proximity countdown chimes.',
    deepDiveSpecs: [
      'Water treatment, reliability & seasonal badges (Tier 1 tap through Tier 4 emergency tank)',
      'opening_hours ETA checks and CLOSED_TEMPORARILY warnings prevent riding to shuttered stores',
      'Nearest bailout / escape town lookup plus audio turn and proximity chimes with mute controls',
      'Spatial deduplication merges duplicate pins within 200m to keep descents decluttered',
    ],
    route: '/features/waypoint-water',
    iconSvg:
      'M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z',
  },
  {
    id: 'climb-analytics',
    pillarNumber: 5,
    title: 'Climb & Pass Analytics',
    badge: 'Satellite Elevation Contours',
    badgeColor: 'border-orange-500/30 text-orange-400 bg-orange-950/40',
    formula:
      'Time high-altitude summits to crest 12,000 ft passes before dangerous afternoon lightning storms build.',
    description:
      'Replaces drifting barometric sensors with satellite digital elevation contours. Displays slope gradient color spectrums, real-time vertical ascent metrics, and summit storm arrival windows.',
    deepDiveSpecs: [
      'Color-coded gradient bands: <4% rolling green, 4-8% yellow, 8-12% orange, >12% crimson hike-a-bike',
      'Client-side Zwift .zwo climb workout export (ERG & FreeRide modes) for race-specific prep',
      'Hike-a-bike fatigue modeling on 500m-smoothed grades with daylight summit arrival windows',
      'Glanceable vertical climbing meters, current grade %, FIETS score, and distance to crest',
    ],
    route: '/features/climb-analytics',
    iconSvg: 'M13 7h8m0 0v8m0-8l-8 8-4-4-6 6',
  },
  {
    id: 'offline-mapping',
    pillarNumber: 6,
    title: 'Offline Vector Cartography & Navigation',
    badge: '100% Offline 60fps Vector',
    badgeColor: 'border-teal-500/30 text-teal-400 bg-teal-950/40',
    formula:
      'Fluid 60fps topo navigation that runs for weeks with zero cellular reception and minimal battery drain.',
    description:
      'Zero fragile image tiles. Delivers compact single-file vector packages saved to your device in seconds. Features full 18km trail corridor contours, 60fps dead-reckoning, and off-course alerts.',
    deepDiveSpecs: [
      'Entire 4,300 km trail corridor downloads in seconds and stores in IndexedDB on-device',
      'Night HUD mode (auto/on/off), audio turn & proximity chimes, and live GPS breadcrumb recording',
      'Custom GPX route import, one-tap GPX track export, and cross-device JSON backup/restore',
      'Off-course audio alerts and canyon dead-reckoning keep guidance reliable with zero cell service',
    ],
    route: '/features/offline-mapping',
    iconSvg:
      'M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7',
  },
  {
    id: 'open-source',
    pillarNumber: 7,
    title: 'Open-Source Philosophy & Community Trust',
    badge: '100% Free MIT · Privacy-First',
    badgeColor: 'border-emerald-500/30 text-emerald-400 bg-emerald-950/40',
    formula:
      '100% free under MIT with zero subscriptions, zero accounts, and opt-out privacy-preserving analytics.',
    description:
      'Built for endurance athletes, not venture capitalists. 100% Free and Open Source under MIT License. Routes, maps, and GPX tracks stay on your device; optional broad-area analytics never send exact GPS coordinates and can be disabled in one tap.',
    deepDiveSpecs: [
      'Permissive MIT License guarantees the platform remains permanently free and open to everyone',
      'Zero accounts, zero passwords, zero credit cards, and zero $80/year subscription paywalls',
      'No exact GPS coordinates ever uploaded — privacy-preserving analytics are opt-out in Settings',
      'Full data portability: custom GPX import/export, Zwift .zwo export, and JSON backup/restore',
    ],
    route: '/features/open-source',
    iconSvg:
      'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z',
  },
];
