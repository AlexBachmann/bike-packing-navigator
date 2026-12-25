import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AtlasMapMarker, AtlasTrackPoint } from '../../data';

interface MapTile {
  readonly url: string;
  readonly x: number;
  readonly y: number;
}

interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface ProjectedMarker {
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly displayLabel: string;
  readonly color: string;
  readonly showLabel: boolean;
  readonly labelX: number;
  readonly labelY: number;
  readonly labelW: number;
  readonly labelH: number;
  readonly textX: number;
  readonly textY: number;
}

const TILE_SIZE = 256;

export function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * Math.pow(2, zoom) * TILE_SIZE;
}

export function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
    Math.pow(2, zoom) *
    TILE_SIZE
  );
}

function boxesOverlap(a: LabelBox, b: LabelBox, pad: number): boolean {
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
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
      <!-- Topographic contour grid fallback -->
      <div
        class="pointer-events-none absolute inset-0 opacity-25"
        style="background-image: radial-gradient(circle at 25% 30%, rgba(46,160,67,0.18), transparent 55%), radial-gradient(circle at 75% 70%, rgba(0,217,255,0.14), transparent 55%), linear-gradient(rgba(48,54,61,0.35) 1px, transparent 1px), linear-gradient(90deg, rgba(48,54,61,0.35) 1px, transparent 1px); background-size: 100% 100%, 100% 100%, 36px 36px, 36px 36px;"
      ></div>

      @if (layout(); as lay) {
        <!-- Unified Web Mercator SVG: tiles, track, and markers share one exact coordinate space -->
        <svg
          [attr.viewBox]="'0 0 ' + lay.vbW + ' ' + lay.vbH"
          preserveAspectRatio="xMidYMid meet"
          class="absolute inset-0 h-full w-full overflow-hidden"
        >
          <!-- Esri World Topo Map tiles -->
          <g style="filter: brightness(0.58) contrast(1.12) saturate(0.7);">
            @for (tile of lay.tiles; track tile.url) {
              <image
                [attr.href]="tile.url"
                [attr.x]="tile.x"
                [attr.y]="tile.y"
                width="256"
                height="256"
                preserveAspectRatio="none"
                (error)="$any($event.target).style.display = 'none'"
              />
            }
          </g>

          <!-- Subtle dark scrim for vector contrast -->
          <rect
            [attr.x]="lay.scrimX"
            [attr.y]="lay.scrimY"
            [attr.width]="lay.scrimW"
            [attr.height]="lay.scrimH"
            fill="#0b1220"
            fill-opacity="0.22"
          />

          <!-- Soft cyan corridor -->
          @if (lay.polyline) {
            <polyline
              [attr.points]="lay.polyline"
              fill="none"
              stroke="#00d9ff"
              stroke-opacity="0.22"
              [attr.stroke-width]="11 * lay.scale"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <!-- Primary track line -->
            <polyline
              [attr.points]="lay.polyline"
              fill="none"
              [attr.stroke]="accentColor()"
              [attr.stroke-width]="3 * lay.scale"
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
              [attr.stroke-width]="4 * lay.scale"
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
                [attr.r]="8 * lay.scale"
                [attr.fill]="m.color"
                fill-opacity="0.22"
              />
              <circle
                [attr.cx]="m.x"
                [attr.cy]="m.y"
                [attr.r]="4.5 * lay.scale"
                [attr.fill]="m.color"
                stroke="#0d1117"
                [attr.stroke-width]="1.5 * lay.scale"
              />
              @if (m.showLabel && m.displayLabel) {
                <rect
                  [attr.x]="m.labelX"
                  [attr.y]="m.labelY"
                  [attr.width]="m.labelW"
                  [attr.height]="m.labelH"
                  [attr.rx]="4 * lay.scale"
                  fill="#0d1117"
                  fill-opacity="0.88"
                  stroke="#30363d"
                  [attr.stroke-width]="0.8 * lay.scale"
                />
                <text
                  [attr.x]="m.textX"
                  [attr.y]="m.textY"
                  fill="#e6edf3"
                  [attr.font-size]="10 * lay.scale"
                  font-family="JetBrains Mono, monospace"
                >
                  {{ m.displayLabel }}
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

    // Pick highest integer zoom where route fits comfortably inside 600x340 Web Mercator units
    let zoom = 2;
    for (let z = 14; z >= 2; z--) {
      const dx = lonToWorldX(maxLon, z) - lonToWorldX(minLon, z);
      const dy = latToWorldY(minLat, z) - latToWorldY(maxLat, z);
      if (dx <= 600 && dy <= 340) {
        zoom = z;
        break;
      }
    }

    const dx = lonToWorldX(maxLon, zoom) - lonToWorldX(minLon, zoom);
    const dy = latToWorldY(minLat, zoom) - latToWorldY(maxLat, zoom);
    const vbH = Math.max(dy * 1.32, 180);
    const vbW = Math.max(dx * 1.45, vbH * (16 / 9));
    const scale = vbH / 360;

    const centerX = 0.5 * (lonToWorldX(minLon, zoom) + lonToWorldX(maxLon, zoom));
    const centerY = 0.5 * (latToWorldY(minLat, zoom) + latToWorldY(maxLat, zoom));
    const originX = centerX - vbW / 2;
    const originY = centerY - vbH / 2;

    const toSvg = (lat: number, lon: number) => ({
      x: lonToWorldX(lon, zoom) - originX,
      y: latToWorldY(lat, zoom) - originY,
    });

    const polyline = pts
      .map((p) => {
        const pt = toSvg(p[0], p[1]);
        return `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
      })
      .join(' ');

    const hlStart = this.highlightStartKm();
    const highlightPolyline =
      hlStart != null
        ? pts
            .filter((p) => p[3] >= hlStart)
            .map((p) => {
              const pt = toSvg(p[0], p[1]);
              return `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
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

    const placedBoxes: LabelBox[] = [];
    const boxH = 18 * scale;
    const padX = 8 * scale;
    const margin = 6 * scale;
    const markers: ProjectedMarker[] = mk.map((m, idx) => {
      const pt = toSvg(m.lat, m.lon);
      const isEndpoint = m.kind === 'start' || m.kind === 'summit';
      const wantsLabel = Boolean(m.label) && (mk.length <= 6 || idx < 2 || isEndpoint);
      const displayLabel = m.label.length > 18 ? `${m.label.slice(0, 17)}…` : m.label;
      const boxW = Math.min(130, displayLabel.length * 6.5 + 12) * scale;
      const labelY = pt.y - boxH / 2 - 1 * scale;

      const rightBox: LabelBox = { x: pt.x + padX, y: labelY, width: boxW, height: boxH };
      const leftBox: LabelBox = { x: pt.x - padX - boxW, y: labelY, width: boxW, height: boxH };

      let showLabel = wantsLabel;
      let chosen = rightBox;
      if (wantsLabel) {
        const rightFits = rightBox.x + rightBox.width <= vbW - margin;
        const rightHits = placedBoxes.some((b) => boxesOverlap(rightBox, b, 3 * scale));
        const leftFits = leftBox.x >= margin;
        const leftHits = placedBoxes.some((b) => boxesOverlap(leftBox, b, 3 * scale));

        if (rightFits && !rightHits) {
          chosen = rightBox;
        } else if (leftFits && !leftHits) {
          chosen = leftBox;
        } else if (!rightHits) {
          chosen = rightBox;
        } else if (!leftHits) {
          chosen = leftBox;
        } else if (!isEndpoint) {
          showLabel = false;
        } else {
          chosen = rightFits ? rightBox : leftBox;
        }

        if (showLabel) {
          placedBoxes.push(chosen);
        }
      }

      return {
        x: pt.x,
        y: pt.y,
        label: m.label,
        displayLabel,
        color: colorMap[m.kind] ?? '#94a3b8',
        showLabel,
        labelX: chosen.x,
        labelY: chosen.y,
        labelW: chosen.width,
        labelH: chosen.height,
        textX: chosen.x + 6 * scale,
        textY: chosen.y + 12.5 * scale,
      };
    });

    // Cover a generous padded extent around the viewBox so wide/tall containers never show empty edges
    const maxTile = Math.pow(2, zoom) - 1;
    const minTileX = Math.max(0, Math.floor((originX - vbW * 0.65) / TILE_SIZE));
    const maxTileX = Math.min(maxTile, Math.floor((originX + vbW * 1.65) / TILE_SIZE));
    const minTileY = Math.max(0, Math.floor((originY - vbH * 0.65) / TILE_SIZE));
    const maxTileY = Math.min(maxTile, Math.floor((originY + vbH * 1.65) / TILE_SIZE));
    const tiles: MapTile[] = [];
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        tiles.push({
          url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${zoom}/${ty}/${tx}`,
          x: tx * TILE_SIZE - originX,
          y: ty * TILE_SIZE - originY,
        });
      }
    }

    const scrimX = minTileX * TILE_SIZE - originX;
    const scrimY = minTileY * TILE_SIZE - originY;
    const scrimW = (maxTileX - minTileX + 1) * TILE_SIZE;
    const scrimH = (maxTileY - minTileY + 1) * TILE_SIZE;

    return {
      zoom,
      vbW,
      vbH,
      scale,
      polyline,
      highlightPolyline,
      markers,
      tiles,
      scrimX,
      scrimY,
      scrimW,
      scrimH,
    };
  });
}
