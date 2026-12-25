import { Injectable, inject } from '@angular/core';
import { RouteSectionMeta } from '../../data/models/pmtiles.model';
import { RouteSummary } from '../../data/models/route.model';
import { resolveBaseHref } from '../http/base-href.interceptor';
import { PmtilesDbService } from './pmtiles-db.service';

const EXACT_FALLBACK_SIZES_BYTES: Readonly<Record<string, number>> = {
  'tour-divide-2025': 34937503 + 23569078 + 33990953 + 20664386,
  'hellenic-mountain-race-2026': 92930365,
  'silk-road-mountain-race-2026': 35374190,
  'atlas-mountain-race-2026': 30456132,
  'colorado-trail': 36177171,
  'highland-trail-550': 36208507,
  'arizona-trail-300': 20555757
};

@Injectable({
  providedIn: 'root'
})
export class PmtilesMetadataService {
  private readonly dbService = inject(PmtilesDbService);
  private readonly manifestSizes = new Map<string, number>();
  private readonly manifestSections = new Map<string, RouteSectionMeta[]>();

  /**
   * Registers exact archive byte sizes and section lists parsed from the route manifest.
   */
  registerRouteSizes(routes: readonly RouteSummary[]): void {
    for (const r of routes || []) {
      if (!r || !r.id) continue;
      if (typeof r.pmtilesSizeBytes === 'number' && r.pmtilesSizeBytes > 0) {
        this.manifestSizes.set(r.id, r.pmtilesSizeBytes);
      }
      if (Array.isArray(r.pmtilesSections) && r.pmtilesSections.length > 0) {
        const metas: RouteSectionMeta[] = r.pmtilesSections.map((sec) => ({
          sectionId: sec.sectionId,
          name: sec.name,
          filename: sec.filename,
          estimatedSizeBytes: sec.sizeBytes,
          url: resolveBaseHref(`/data/routes/${r.id}/${sec.filename}`)
        }));
        this.manifestSections.set(r.id, metas);
      }
    }
  }

  hasSections(routeId: string): boolean {
    const dynamic = this.manifestSections.get(routeId);
    if (dynamic && dynamic.length > 1) return true;
    return routeId === 'tour-divide-2025';
  }

  getRouteSections(routeId: string): RouteSectionMeta[] {
    const dynamic = this.manifestSections.get(routeId);
    if (dynamic && dynamic.length > 0) {
      return dynamic;
    }

    if (routeId === 'tour-divide-2025') {
      return [
        {
          sectionId: '1',
          name: 'Section 1: Canada & Montana',
          filename: 'section-1.pmtiles',
          estimatedSizeBytes: 34937503,
          url: resolveBaseHref('/data/routes/tour-divide-2025/section-1.pmtiles')
        },
        {
          sectionId: '2',
          name: 'Section 2: Wyoming',
          filename: 'section-2.pmtiles',
          estimatedSizeBytes: 23569078,
          url: resolveBaseHref('/data/routes/tour-divide-2025/section-2.pmtiles')
        },
        {
          sectionId: '3',
          name: 'Section 3: Colorado',
          filename: 'section-3.pmtiles',
          estimatedSizeBytes: 33990953,
          url: resolveBaseHref('/data/routes/tour-divide-2025/section-3.pmtiles')
        },
        {
          sectionId: '4',
          name: 'Section 4: New Mexico',
          filename: 'section-4.pmtiles',
          estimatedSizeBytes: 20664386,
          url: resolveBaseHref('/data/routes/tour-divide-2025/section-4.pmtiles')
        }
      ];
    }

    return [
      {
        sectionId: 'full',
        name: 'Full Route Corridor',
        filename: 'corridor.pmtiles',
        estimatedSizeBytes: this.getEstimatedSizeBytes(routeId),
        url: resolveBaseHref(`/data/routes/${routeId}/corridor.pmtiles`)
      }
    ];
  }

  getEstimatedSizeBytes(routeId: string): number {
    const dynamic = this.manifestSizes.get(routeId);
    if (dynamic !== undefined && dynamic > 0) {
      return dynamic;
    }
    return EXACT_FALLBACK_SIZES_BYTES[routeId] ?? 20555757;
  }

  getEstimatedSize(routeId: string): string {
    if (this.hasSections(routeId)) {
      const sections = this.getRouteSections(routeId);
      const totalMb = Math.round(this.getEstimatedSizeBytes(routeId) / (1024 * 1024));
      return `~${totalMb} MB (${sections.length} sections)`;
    }
    const mb = Math.round(this.getEstimatedSizeBytes(routeId) / (1024 * 1024));
    return `~${mb} MB`;
  }

  formatBytes(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }

  async getStorageEstimate(): Promise<{ usedBytes: number; quotaBytes: number }> {
    const usedBytes = await this.dbService.getTotalStorageBytes();
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        return { usedBytes: est.usage ?? usedBytes, quotaBytes: est.quota ?? (50 * 1024 * 1024 * 1024) };
      } catch {
        // Fall back to estimated
      }
    }
    return { usedBytes, quotaBytes: 50 * 1024 * 1024 * 1024 };
  }
}
