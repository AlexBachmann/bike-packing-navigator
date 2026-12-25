import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { AtlasProfilePoint } from '../../data';

interface ChartSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: string;
}

interface HabBand {
  readonly x: number;
  readonly width: number;
}

@Component({
  selector: 'app-climb-profile-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative w-full select-none">
      @if (points().length >= 2) {
        <svg
          [attr.viewBox]="'0 0 ' + svgW + ' ' + svgH"
          class="w-full overflow-visible"
          [style.height.px]="heightPx()"
          role="img"
          [attr.aria-label]="ariaLabel()"
          (pointermove)="onPointerMove($event)"
          (pointerleave)="hoveredIdx.set(null)"
        >
          <defs>
            <linearGradient [id]="gradId()" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#2ea043" stop-opacity="0.38" />
              <stop offset="100%" stop-color="#0d1117" stop-opacity="0.03" />
            </linearGradient>
          </defs>

          <!-- Horizontal gridlines -->
          @for (tick of yTicks(); track tick.label) {
            <line
              [attr.x1]="padL"
              [attr.x2]="svgW - padR"
              [attr.y1]="tick.y"
              [attr.y2]="tick.y"
              stroke="#30363d"
              stroke-dasharray="3 4"
              stroke-width="1"
            />
            <text
              [attr.x]="padL - 8"
              [attr.y]="tick.y + 4"
              text-anchor="end"
              fill="#8b949e"
              font-size="11"
              font-family="JetBrains Mono, monospace"
            >
              {{ tick.label }}
            </text>
          }

          <!-- Hike-a-bike crimson bands -->
          @for (band of habBands(); track $index) {
            <rect
              [attr.x]="band.x"
              [attr.y]="padT"
              [attr.width]="band.width"
              [attr.height]="plotH"
              fill="#f85149"
              fill-opacity="0.16"
            />
            <rect
              [attr.x]="band.x"
              [attr.y]="padT"
              [attr.width]="band.width"
              [attr.height]="3"
              fill="#f85149"
            />
          }

          <!-- Area fill -->
          <path [attr.d]="areaPath()" [attr.fill]="'url(#' + gradId() + ')'" />

          <!-- Grade-colored stroke segments -->
          @for (seg of lineSegments(); track $index) {
            <line
              [attr.x1]="seg.x1"
              [attr.y1]="seg.y1"
              [attr.x2]="seg.x2"
              [attr.y2]="seg.y2"
              [attr.stroke]="seg.color"
              stroke-width="2.5"
              stroke-linecap="round"
            />
          }

          <!-- X axis labels -->
          @for (tick of xTicks(); track tick.label) {
            <text
              [attr.x]="tick.x"
              [attr.y]="svgH - 8"
              [attr.text-anchor]="tick.anchor"
              fill="#8b949e"
              font-size="11"
              font-family="JetBrains Mono, monospace"
            >
              {{ tick.label }}
            </text>
          }

          <!-- Hover crosshair -->
          @if (activePoint(); as ap) {
            <line
              [attr.x1]="ap.x"
              [attr.x2]="ap.x"
              [attr.y1]="padT"
              [attr.y2]="padT + plotH"
              stroke="#00d9ff"
              stroke-width="1"
              stroke-dasharray="3 3"
            />
            <circle
              [attr.cx]="ap.x"
              [attr.cy]="ap.y"
              r="5"
              [attr.fill]="ap.pt.hab ? '#f85149' : '#00d9ff'"
              stroke="#0d1117"
              stroke-width="2"
            />
          }
        </svg>

        <!-- Dynamic tooltip -->
        @if (activePoint(); as ap) {
          <div
            class="pointer-events-none absolute top-2 z-10 rounded-lg border border-slate-700 bg-slate-950/95 px-2.5 py-1.5 text-[11px] font-mono shadow-xl"
            [style.left.%]="ap.leftPct"
            [style.transform]="ap.leftPct > 70 ? 'translateX(-100%)' : 'translateX(-10%)'"
          >
            <div class="text-white font-semibold">KM {{ ap.pt.km.toFixed(1) }} • {{ ap.pt.ele.toFixed(0) }} m</div>
            <div [class]="ap.pt.hab ? 'text-rose-400' : ap.pt.gradePct >= 8 ? 'text-amber-400' : 'text-emerald-400'">
              {{ ap.pt.gradePct >= 0 ? '+' : '' }}{{ ap.pt.gradePct.toFixed(1) }}% grade
              @if (ap.pt.hab) {
                <span> • HIKE-A-BIKE</span>
              }
            </div>
          </div>
        }

        <!-- Legend -->
        <div class="mt-2 flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
          <span class="inline-flex items-center gap-1.5">
            <span class="h-2 w-2 rounded-full bg-emerald-400"></span>&lt; 6%
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="h-2 w-2 rounded-full bg-amber-400"></span>6–12%
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="h-2 w-2 rounded-full bg-rose-400"></span>&gt; 12%
          </span>
          @if (habBands().length > 0) {
            <span class="inline-flex items-center gap-1.5 text-rose-400">
              <span class="h-2.5 w-3 rounded-sm bg-rose-500/30 border border-rose-500"></span>
              Empirical Hike-a-Bike{{ habFloorLabel() }}
            </span>
          }
        </div>
      } @else {
        <div class="flex h-40 items-center justify-center rounded-xl border border-slate-800 bg-slate-950/60 text-xs font-mono text-slate-500">
          Elevation profile unavailable
        </div>
      }
    </div>
  `,
})
export class ClimbProfileChartComponent {
  readonly points = input.required<readonly AtlasProfilePoint[]>();
  readonly heightPx = input<number>(210);
  readonly ariaLabel = input<string>('Elevation profile chart');
  readonly habFloorKmh = input<number | null>(null);
  readonly chartId = input<string>('profile-chart');

  readonly svgW = 680;
  readonly svgH = 220;
  readonly padL = 52;
  readonly padR = 14;
  readonly padT = 16;
  readonly padB = 28;
  readonly plotW = this.svgW - this.padL - this.padR;
  readonly plotH = this.svgH - this.padT - this.padB;

  readonly hoveredIdx = signal<number | null>(null);

  readonly gradId = computed(() => `grad-${this.chartId()}`);

  readonly habFloorLabel = computed(() => {
    const floor = this.habFloorKmh();
    return floor ? ` (${floor.toFixed(1)} km/h floor)` : '';
  });

  private readonly bounds = computed(() => {
    const pts = this.points();
    if (pts.length < 2) {
      return { minKm: 0, maxKm: 1, minEle: 0, maxEle: 100 };
    }
    let minKm = pts[0].km;
    let maxKm = pts[pts.length - 1].km;
    let minEle = Infinity;
    let maxEle = -Infinity;
    for (const p of pts) {
      if (p.ele < minEle) minEle = p.ele;
      if (p.ele > maxEle) maxEle = p.ele;
    }
    const elePad = Math.max(40, (maxEle - minEle) * 0.1);
    minEle = Math.max(0, minEle - elePad * 0.5);
    maxEle = maxEle + elePad;
    if (maxKm <= minKm) maxKm = minKm + 1;
    if (maxEle <= minEle) maxEle = minEle + 100;
    return { minKm, maxKm, minEle, maxEle };
  });

  private xOf(km: number): number {
    const b = this.bounds();
    return this.padL + ((km - b.minKm) / (b.maxKm - b.minKm)) * this.plotW;
  }

  private yOf(ele: number): number {
    const b = this.bounds();
    return this.padT + (1 - (ele - b.minEle) / (b.maxEle - b.minEle)) * this.plotH;
  }

  readonly lineSegments = computed<readonly ChartSegment[]>(() => {
    const pts = this.points();
    const out: ChartSegment[] = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const grade = b.gradePct;
      let color = '#2ea043';
      if (a.hab || b.hab || grade >= 12) color = '#f85149';
      else if (grade >= 6) color = '#f59e0b';
      else if (grade <= -4) color = '#38bdf8';
      out.push({
        x1: this.xOf(a.km),
        y1: this.yOf(a.ele),
        x2: this.xOf(b.km),
        y2: this.yOf(b.ele),
        color,
      });
    }
    return out;
  });

  readonly areaPath = computed(() => {
    const pts = this.points();
    if (pts.length < 2) return '';
    const baseY = this.padT + this.plotH;
    const parts = [`M ${this.xOf(pts[0].km).toFixed(1)} ${baseY}`];
    for (const p of pts) {
      parts.push(`L ${this.xOf(p.km).toFixed(1)} ${this.yOf(p.ele).toFixed(1)}`);
    }
    parts.push(`L ${this.xOf(pts[pts.length - 1].km).toFixed(1)} ${baseY} Z`);
    return parts.join(' ');
  });

  readonly habBands = computed<readonly HabBand[]>(() => {
    const pts = this.points();
    const bands: HabBand[] = [];
    let startX: number | null = null;
    for (let i = 0; i < pts.length; i++) {
      const x = this.xOf(pts[i].km);
      if (pts[i].hab && startX === null) {
        startX = x;
      } else if (!pts[i].hab && startX !== null) {
        bands.push({ x: startX, width: Math.max(4, x - startX) });
        startX = null;
      }
    }
    if (startX !== null) {
      const endX = this.xOf(pts[pts.length - 1].km);
      bands.push({ x: startX, width: Math.max(4, endX - startX) });
    }
    return bands;
  });

  readonly yTicks = computed(() => {
    const b = this.bounds();
    const steps = 3;
    const out: { y: number; label: string }[] = [];
    for (let i = 0; i <= steps; i++) {
      const val = b.minEle + ((b.maxEle - b.minEle) * i) / steps;
      out.push({ y: this.yOf(val), label: `${Math.round(val)}m` });
    }
    return out;
  });

  readonly xTicks = computed(() => {
    const b = this.bounds();
    const mid = 0.5 * (b.minKm + b.maxKm);
    return [
      { x: this.padL, label: `${b.minKm.toFixed(0)} km`, anchor: 'start' },
      { x: this.padL + this.plotW / 2, label: `${mid.toFixed(0)} km`, anchor: 'middle' },
      { x: this.svgW - this.padR, label: `${b.maxKm.toFixed(0)} km`, anchor: 'end' },
    ];
  });

  readonly activePoint = computed(() => {
    const idx = this.hoveredIdx();
    const pts = this.points();
    if (idx === null || idx < 0 || idx >= pts.length) return null;
    const pt = pts[idx];
    const x = this.xOf(pt.km);
    const y = this.yOf(pt.ele);
    return { pt, x, y, leftPct: Math.max(4, Math.min(96, (x / this.svgW) * 100)) };
  });

  onPointerMove(event: PointerEvent): void {
    const pts = this.points();
    if (pts.length < 2) return;
    const svg = event.currentTarget as SVGSVGElement | null;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * this.svgW;
    const frac = Math.max(0, Math.min(1, (svgX - this.padL) / this.plotW));
    const idx = Math.round(frac * (pts.length - 1));
    this.hoveredIdx.set(idx);
  }
}
