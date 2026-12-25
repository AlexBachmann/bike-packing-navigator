import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AtlasMapMarker, AtlasTrackPoint } from '../../data';

interface MapTile {
  readonly url: string;
  readonly left: number;
  readonly top: number;
}

interface ProjectedMarker {
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly color: string;
  readonly showLabel: boolean;
}

const TILE_SIZE = 256;

function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * Math.pow(2, zoom) * TILE_SIZE;
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
    Math.pow(2, zoom) *
    TILE_SIZE
  );
}

@Component({
  selector: 'app-atlas-map',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="relative overflow-hidden rounded-xl border border-slate-800 bg-[#0b1220] select-none"
      [style.height.px]="heightPx()"
      role="img"
      [attr.aria-label]="ariaLabel()"
    >
      <!-- Topographic contour grid fallback + Esri World Topo Map tiles -->
      <div
        class="pointer-events-none absolute inset-0 opacity-25"
        style="background-image: radial-gradient(circle at 25% 30%, rgba(46,160,67,0.18), transparent 55%), radial-gradient(circle at 75% 70%, rgba(0,217,255,0.14), transparent 55%), linear-gradient(rgba(48,54,61,0.35) 1px, transparent 1px), linear-gradient(90deg, rgba(48,54,61,0.35) 1px, transparent 1px); background-size: 100% 100%, 100% 100%, 36px 36px, 36px 36px;"
      ></div>

      @if (layout(); as lay) {
        <div
          class="pointer-events-none absolute inset-0"
          style="filter: brightness(0.45) contrast(1.15) saturate(0.75) hue-rotate(175deg);"
        >
          @for (tile of lay.tiles; track tile.url) {
            <img
              [src]="tile.url"
              alt=""
              width="256"
              height="256"
              loading="lazy"
              decoding="async"
              class="absolute max-w-none"
              [style.left.px]="tile.left"
              [style.top.px]="tile.top"
              (error)="$any($event.target).style.display = 'none'"
            />
          }
        </div>

        <!-- SVG track & markers overlay -->
        <svg
          [attr.viewBox]="'0 0 ' + viewW + ' ' + viewH"
          preserveAspectRatio="xMidYMid slice"
          class="absolute inset-0 h-full w-full"
        >
          <!-- Soft cyan corridor -->
          @if (lay.polyline) {
            <polyline
              [attr.points]="lay.polyline"
              fill="none"
              stroke="#00d9ff"
              stroke-opacity="0.22"
              stroke-width="11"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <!-- Primary track line -->
            <polyline
              [attr.points]="lay.polyline"
              fill="none"
              [attr.stroke]="accentColor()"
              stroke-width="3"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          }

          <!-- Optional highlight tail (e.g., hike-a-bike section) -->
          @if (lay.highlightPolyline) {
            <polyline
              [attr.points]="lay.highlightPolyline"
              fill="none"
              stroke="#f85149"
              stroke-width="4"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          }

          <!-- Markers -->
          @for (m of lay.markers; track $index) {
            <g>
              <circle
                [attr.cx]="m.x"
                [attr.cy]="m.y"
                r="8"
                [attr.fill]="m.color"
                fill-opacity="0.22"
              />
              <circle
                [attr.cx]="m.x"
                [attr.cy]="m.y"
                r="4.5"
                [attr.fill]="m.color"
                stroke="#0d1117"
                stroke-width="1.5"
              />
              @if (m.showLabel && m.label) {
                <rect
                  [attr.x]="m.x + 8"
                  [attr.y]="m.y - 10"
                  [attr.width]="Math.min(130, m.label.length * 6.5 + 12)"
                  height="18"
                  rx="4"
                  fill="#0d1117"
                  fill-opacity="0.88"
                  stroke="#30363d"
                  stroke-width="0.8"
                />
                <text
                  [attr.x]="m.x + 14"
                  [attr.y]="m.y + 3"
                  fill="#e6edf3"
                  font-size="10"
                  font-family="JetBrains Mono, monospace"
                >
                  {{ m.label.length > 18 ? m.label.slice(0, 17) + '…' : m.label }}
                </text>
              }
            </g>
          }
        </svg>
      }

      @if (badge()) {
        <div
          class="absolute top-2.5 right-2.5 rounded-lg border border-cyan-500/30 bg-slate-950/90 px-2.5 py-1 text-[10px] font-mono font-semibold text-cyan-300 backdrop-blur"
        >
          {{ badge() }}
        </div>
      }

      <div
        class="pointer-events-none absolute bottom-1.5 left-2 rounded bg-slate-950/75 px-1.5 py-0.5 text-[9px] font-mono text-slate-400"
      >
        Esri World Topo
      </div>
    </div>
  `,
})
export class AtlasMapComponent {
  readonly track = input.required<readonly AtlasTrackPoint[]>();
  readonly markers = input<readonly AtlasMapMarker[]>([]);
  readonly heightPx = input<number>(280);
  readonly badge = input<string>('');
  readonly accentColor = input<string>('#2ea043');
  readonly highlightStartKm = input<number | null>(null);
  readonly ariaLabel = input<string>('Topographic route map');

  readonly viewW = 640;
  readonly viewH = 360;
  readonly Math = Math;

  readonly layout = computed(() => {
    const pts = this.track();
    const mk = this.markers();
    const allLat: number[] = [];
    const allLon: number[] = [];
    for (const p of pts) {
      allLat.push(p[0]);
      allLon.push(p[1]);
    }
    for (const m of mk) {
      allLat.push(m.lat);
      allLon.push(m.lon);
    }
    if (allLat.length === 0) return null;

    let minLat = Math.min(...allLat);
    let maxLat = Math.max(...allLat);
    let minLon = Math.min(...allLon);
    let maxLon = Math.max(...allLon);
    if (maxLat - minLat < 0.01) {
      minLat -= 0.008;
      maxLat += 0.008;
    }
    if (maxLon - minLon < 0.01) {
      minLon -= 0.01;
      maxLon += 0.01;
    }

    // Choose zoom so track fits inside viewW x viewH with comfortable padding
    let zoom = 12;
    for (let z = 14; z >= 2; z--) {
      const dx = lonToWorldX(maxLon, z) - lonToWorldX(minLon, z);
      const dy = latToWorldY(minLat, z) - latToWorldY(maxLat, z);
      if (dx <= this.viewW * 0.78 && dy <= this.viewH * 0.74) {
        zoom = z;
        break;
      }
    }

    const centerX = 0.5 * (lonToWorldX(minLon, zoom) + lonToWorldX(maxLon, zoom));
    const centerY = 0.5 * (latToWorldY(minLat, zoom) + latToWorldY(maxLat, zoom));
    const originX = centerX - this.viewW / 2;
    const originY = centerY - this.viewH / 2;

    const toSvg = (lat: number, lon: number) => ({
      x: lonToWorldX(lon, zoom) - originX,
      y: latToWorldY(lat, zoom) - originY,
    });

    const polyline = pts
      .map((p) => {
        const pt = toSvg(p[0], p[1]);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');

    const hlStart = this.highlightStartKm();
    const highlightPolyline =
      hlStart != null
        ? pts
            .filter((p) => p[3] >= hlStart)
            .map((p) => {
              const pt = toSvg(p[0], p[1]);
              return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
            })
            .join(' ')
        : '';

    const colorMap: Record<AtlasMapMarker['kind'], string> = {
      start: '#2ea043',
      summit: '#f85149',
      town: '#00d9ff',
      grocery: '#2ea043',
      lodging: '#00d9ff',
      campground: '#38bdf8',
      bike_shop: '#f59e0b',
      water: '#60a5fa',
      other: '#94a3b8',
    };

    const markers: ProjectedMarker[] = mk.map((m, idx) => {
      const pt = toSvg(m.lat, m.lon);
      return {
        x: pt.x,
        y: pt.y,
        label: m.label,
        color: colorMap[m.kind] ?? '#94a3b8',
        showLabel: mk.length <= 6 || idx < 2 || m.kind === 'start' || m.kind === 'summit',
      };
    });

    // Compute visible Esri World_Topo_Map tiles
    const maxTile = Math.pow(2, zoom) - 1;
    const minTileX = Math.max(0, Math.floor(originX / TILE_SIZE));
    const maxTileX = Math.min(maxTile, Math.floor((originX + this.viewW) / TILE_SIZE));
    const minTileY = Math.max(0, Math.floor(originY / TILE_SIZE));
    const maxTileY = Math.min(maxTile, Math.floor((originY + this.viewH) / TILE_SIZE));
    const tiles: MapTile[] = [];
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        tiles.push({
          url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${zoom}/${ty}/${tx}`,
          left: tx * TILE_SIZE - originX,
          top: ty * TILE_SIZE - originY,
        });
      }
    }

    return { polyline, highlightPolyline, markers, tiles };
  });
}
