import { ShowcaseView } from '../marketing.models';

export const SHOWCASE_VIEWS: readonly ShowcaseView[] = [
  {
    id: 'cockpit',
    name: 'Live Ride Cockpit',
    tag: 'High-Contrast 60fps HUD',
    title: 'Glanceable Heads-Up Cockpit with Proximity Intelligence',
    description:
      'Continuous speed, gradient-colored climb profiles, audio turn chimes, night HUD mode, live GPS breadcrumb recording, and 4-tier water safety alerts. Tested at 24 km/h across Tour Divide Mile 150 near Fernie, BC.',
    hasVideo: true,
    videoWebm: 'assets/videos/cockpit-loop.webm',
    videoMp4: 'assets/videos/cockpit-loop.mp4',
    desktopImg: 'assets/images/screenshot-cockpit-desktop.webp',
    mobileImg: 'assets/images/screenshot-cockpit-mobile.webp',
    telemetryPills: [
      { label: 'Mile', value: '150.0', color: 'text-emerald-400' },
      { label: 'Speed', value: '24.5 km/h', color: 'text-cyan-400' },
      { label: 'Grade', value: '+3.8%', color: 'text-amber-400' },
      { label: 'Lookahead Water', value: 'in 500m (next 18km)', color: 'text-emerald-400' },
    ],
  },
  {
    id: 'elevation',
    name: 'Elevation & Climb Weather',
    tag: 'Topographic Elevation',
    title: 'Slope Gradient Spectrum & Summit Thunderstorm Pins',
    description:
      'Microsegmented 50m grade bands (<4% rolling green, 4-8% yellow, 8-12% orange, >12% crimson hike-a-bike) with real-time cursor scrubbing and projected summit storm windows.',
    hasVideo: true,
    videoWebm: 'assets/videos/elevation-loop.webm',
    videoMp4: 'assets/videos/elevation-loop.mp4',
    desktopImg: 'assets/images/screenshot-elevation-desktop.webp',
    mobileImg: 'assets/images/screenshot-elevation-mobile.webp',
    telemetryPills: [
      { label: 'Summit Pass', value: '2,140m Elev', color: 'text-amber-400' },
      { label: 'Climb Gradient', value: '9.2% Avg', color: 'text-orange-400' },
      { label: 'Hike-a-Bike Zone', value: '1.8 km (>14%)', color: 'text-rose-400' },
      { label: 'Summit Storm Risk', value: '15:00 Window', color: 'text-rose-400' },
    ],
  },
  {
    id: 'resupply',
    name: 'Resupply & Nutrition',
    tag: 'Metabolic Resupply & Nutrition',
    title: 'Metabolic Caloric Planner & Department-Grouped Shopping Lists',
    description:
      'Calculates active energy expenditure using personalized BMR demographics, weather-scaled hydration/sodium, and GI carb oxidation targets. Chains multi-stop itineraries and flags closing hours before you roll in.',
    hasVideo: false,
    desktopImg: 'assets/images/screenshot-resupply-desktop.webp',
    mobileImg: 'assets/images/screenshot-resupply-mobile.webp',
    telemetryPills: [
      { label: 'Daily Burn', value: '5,840 kcal', color: 'text-amber-400' },
      { label: 'Fueling Target', value: '60g Carbs/Hour', color: 'text-emerald-400' },
      { label: 'Recipes Loaded', value: '18 Dietary-Tagged', color: 'text-cyan-400' },
      { label: 'Carrying Schedule', value: '3.2 Days to Town', color: 'text-emerald-400' },
    ],
  },
  {
    id: 'map',
    name: 'Vector Map & Offline Cache',
    tag: 'Offline Vector Cartography',
    title: 'Complete 18km Route Corridor Offline Vector Cartography',
    description:
      'Compact single-file route corridor packages stored locally on your device. Seamless multi-region route stitching, 60fps dead-reckoning during GPS canyon dropouts, and intelligent switchback filtering.',
    hasVideo: true,
    videoWebm: 'assets/videos/map-loop.webm',
    videoMp4: 'assets/videos/map-loop.mp4',
    desktopImg: 'assets/images/screenshot-map-desktop.webp',
    mobileImg: 'assets/images/screenshot-map-mobile.webp',
    telemetryPills: [
      { label: 'Corridor Cache', value: 'Single-File Package', color: 'text-emerald-400' },
      { label: 'Corridor Buffer', value: '18 km Width', color: 'text-cyan-400' },
      { label: 'Canyon Tracking', value: '60fps Dead-Reckon', color: 'text-emerald-400' },
      { label: 'Offline Storage', value: '100% Local Device', color: 'text-amber-400' },
    ],
  },
  {
    id: 'waypoints',
    name: 'Waypoint & Water Filters',
    tag: '4-Tier Water Verification',
    title: 'Curated Water Reliability & Spatial Deduplication',
    description:
      'Deduplicates overlapping water features within 200m, surfaces treatment/reliability safety badges, checks opening_hours against ETA, and pinpoints the nearest bailout town.',
    hasVideo: false,
    desktopImg: 'assets/images/screenshot-waypoints-desktop.webp',
    mobileImg: 'assets/images/screenshot-waypoints-mobile.webp',
    telemetryPills: [
      { label: 'Water Tiers', value: '4 Classifications', color: 'text-cyan-400' },
      { label: 'Dedup Radius', value: '200m Spatial', color: 'text-emerald-400' },
      { label: 'Dry Gap Warning', value: '>30 km Alert', color: 'text-rose-400' },
      { label: 'Lookahead Gate', value: '>1.0 mi Filter', color: 'text-amber-400' },
    ],
  },
];
