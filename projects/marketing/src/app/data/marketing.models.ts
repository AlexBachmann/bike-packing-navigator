export type ShowcaseDeviceMode = 'desktop' | 'mobile';

export interface TelemetryPill {
  readonly label: string;
  readonly value: string;
  readonly color: string;
}

export interface ShowcaseView {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly title: string;
  readonly description: string;
  readonly hasVideo: boolean;
  readonly videoWebm?: string;
  readonly videoMp4?: string;
  readonly desktopImg: string;
  readonly mobileImg: string;
  readonly telemetryPills: readonly TelemetryPill[];
}

export interface FeaturePillarItem {
  readonly id: string;
  readonly title: string;
  readonly pillarNumber: number;
  readonly badge: string;
  readonly badgeColor: string;
  readonly formula: string;
  readonly description: string;
  readonly deepDiveSpecs: readonly string[];
  readonly route: string;
  readonly iconSvg: string;
}

export interface ComparisonRow {
  readonly feature: string;
  readonly navigator: string;
  readonly navigatorCheck: boolean;
  readonly strava: string;
  readonly komoot: string;
  readonly ridewithgps: string;
  readonly garmin: string;
}

export interface EquationItem {
  readonly name: string;
  readonly formula: string;
  readonly notes: string;
}

export interface FeatureArchitectureSection {
  readonly title: string;
  readonly body: string;
}

export type FeatureDiagramType =
  | 'power-balance'
  | 'wind-vectors'
  | 'metabolic-bars'
  | 'water-hierarchy'
  | 'climb-profile'
  | 'vector-pmtiles'
  | 'privacy-sovereignty';

export interface FeaturePillarDetail {
  readonly slug: string;
  readonly title: string;
  readonly pillarNumber: number;
  readonly tagline: string;
  readonly headerHook: string;
  readonly badge: string;
  readonly badgeColor: string;
  readonly summary: string;
  readonly hasVideo: boolean;
  readonly videoWebm?: string;
  readonly videoMp4?: string;
  readonly desktopImg: string;
  readonly mobileImg: string;
  readonly imgAlt: string;
  readonly keywords: string;
  readonly diagramType: FeatureDiagramType;
  readonly equations: readonly EquationItem[];
  readonly architectureSections: readonly FeatureArchitectureSection[];
  readonly keyCapabilities: readonly string[];
  readonly technicalHighlights: readonly string[];
  readonly prevSlug: string;
  readonly prevTitle: string;
  readonly nextSlug: string;
  readonly nextTitle: string;
}

export type FeatureDetailData = FeaturePillarDetail;

export interface NavLinkItem {
  readonly label: string;
  readonly routerLink: string;
  readonly fragment?: string;
}

export interface SeoConfig {
  readonly title: string;
  readonly description: string;
  readonly urlPath?: string;
  readonly imageUrl?: string;
  readonly imageAlt?: string;
  readonly keywords?: string;
  readonly schema?: Readonly<Record<string, unknown>>;
}
