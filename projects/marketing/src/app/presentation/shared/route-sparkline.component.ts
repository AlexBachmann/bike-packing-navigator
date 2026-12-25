import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

@Component({
  selector: 'app-route-sparkline',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pathPoints()) {
      <svg
        viewBox="0 0 120 72"
        class="h-full w-full overflow-visible"
        aria-hidden="true"
      >
        <polyline
          [attr.points]="pathPoints()"
          fill="none"
          stroke="#00d9ff"
          stroke-opacity="0.22"
          stroke-width="6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <polyline
          [attr.points]="pathPoints()"
          fill="none"
          stroke="#2ea043"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    }
  `,
})
export class RouteSparklineComponent {
  readonly points = input.required<readonly (readonly [number, number])[]>();

  readonly pathPoints = computed(() => {
    const pts = this.points();
    if (!pts || pts.length < 2) return '';
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const [lat, lon] of pts) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
    const dLat = Math.max(0.01, maxLat - minLat);
    const dLon = Math.max(0.01, maxLon - minLon);
    const pad = 8;
    const availW = 120 - pad * 2;
    const availH = 72 - pad * 2;
    const scale = Math.min(availW / dLon, availH / dLat);
    const offX = (120 - dLon * scale) / 2;
    const offY = (72 - dLat * scale) / 2;
    return pts
      .map(([lat, lon]) => {
        const x = offX + (lon - minLon) * scale;
        const y = offY + (maxLat - lat) * scale;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  });
}
