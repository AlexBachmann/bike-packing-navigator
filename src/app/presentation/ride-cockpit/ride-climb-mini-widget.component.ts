import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ActiveClimbStatus } from '../../features/ride-cockpit/ride-cockpit.viewmodel';

export type { ActiveClimbStatus };

@Component({
  selector: 'app-ride-climb-mini-widget',
  standalone: true,
  template: `
    @if (climbStatus(); as climb) {
      <div
        data-testid="climb-mini-widget"
        class="pointer-events-auto flex-1 max-w-[260px] sm:max-w-[320px] mx-auto bg-slate-950/90 border border-slate-800/90 rounded-2xl px-2.5 py-1.5 shadow-2xl backdrop-blur-md flex flex-col items-center gap-0.5 animate-in fade-in slide-in-from-bottom-2 duration-200"
      >
        <div class="w-full flex items-center justify-between text-[11px] leading-tight px-1 gap-1">
          <div class="flex items-center gap-1 font-bold text-slate-100 truncate min-w-0">
            <span class="text-amber-400 shrink-0" aria-hidden="true">⛰️</span>
            <span class="truncate">{{ climb.name }}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0 text-slate-300 font-mono text-[10px]">
            <span class="text-amber-400 font-semibold">{{ climb.gradePercent.toFixed(1) }}% avg</span>
            <span class="text-slate-400" aria-hidden="true">•</span>
            <span>
              {{ climb.remainingFormatted }} left@if (climb.etaRemainingFormatted) { · ~{{ climb.etaRemainingFormatted }}}
            </span>
          </div>
        </div>

        <div class="relative w-full h-8 flex items-center justify-center overflow-visible">
          <svg
            [attr.viewBox]="'0 0 ' + climb.miniProfile.width + ' 36'"
            preserveAspectRatio="xMidYMid meet"
            class="w-full h-8 overflow-visible"
            role="img"
            aria-label="Miniature climb profile"
          >
            <defs>
              <linearGradient [id]="'rideMiniSlopeGrad-' + climb.climbId" x1="0%" y1="0%" x2="100%" y2="0%">
                @for (stop of climb.miniProfile.gradientStops; track $index) {
                  <stop [attr.offset]="stop.offset" [attr.stop-color]="stop.color" />
                }
              </linearGradient>

              <linearGradient [id]="'rideMiniAreaGrad-' + climb.climbId" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#10b981" stop-opacity="0.32" />
                <stop offset="60%" stop-color="#059669" stop-opacity="0.12" />
                <stop offset="100%" stop-color="#022c22" stop-opacity="0.0" />
              </linearGradient>
            </defs>

            <path
              [attr.d]="climb.miniProfile.areaPathD"
              [attr.fill]="'url(#rideMiniAreaGrad-' + climb.climbId + ')'"
            />

            <path
              [attr.d]="climb.miniProfile.linePathD"
              fill="none"
              [attr.stroke]="'url(#rideMiniSlopeGrad-' + climb.climbId + ')'"
              stroke-width="1.4"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            <circle
              [attr.cx]="climb.miniProfile.startPoint.x"
              [attr.cy]="climb.miniProfile.startPoint.y"
              r="1.4"
              class="fill-slate-400 opacity-80"
            />

            <circle
              [attr.cx]="climb.miniProfile.summitPoint.x"
              [attr.cy]="climb.miniProfile.summitPoint.y"
              r="2"
              class="fill-cyan-300 stroke-slate-950 stroke-[0.8]"
            />

            @if (climb.miniProfile.riderDot) {
              <line
                [attr.x1]="climb.miniProfile.riderDot.x"
                [attr.y1]="climb.miniProfile.riderDot.y"
                [attr.x2]="climb.miniProfile.riderDot.x"
                [attr.y2]="36"
                stroke="#38bdf8"
                stroke-dasharray="1.5,1.5"
                stroke-width="0.8"
                opacity="0.7"
              />
              <circle
                [attr.cx]="climb.miniProfile.riderDot.x"
                [attr.cy]="climb.miniProfile.riderDot.y"
                r="4"
                class="fill-cyan-400/30 animate-ping"
              />
              <circle
                [attr.cx]="climb.miniProfile.riderDot.x"
                [attr.cy]="climb.miniProfile.riderDot.y"
                r="2"
                class="fill-cyan-300 stroke-slate-950 stroke-[1]"
              />
            }
          </svg>
        </div>

        @if (climb.fastestRecordFormatted && climb.chasingRank) {
          <div
            data-testid="mini-widget-challenge"
            class="w-full flex items-center justify-between text-[9.5px] font-mono px-1 pt-0.5 border-t border-slate-800/80 gap-1.5"
          >
            <span class="text-amber-300 truncate">🏆 #1 {{ climb.fastestRecordFormatted }}</span>
            <span class="text-cyan-300 font-semibold truncate">
              @if (climb.isRecordPace) {
                🔥 Record Pace
              } @else {
                🎯 #{{ climb.chasingRank }} · {{ climb.chasingTimeFormatted }}
              }
            </span>
          </div>
        }
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents'
  }
})
export class RideClimbMiniWidgetComponent {
  readonly climbStatus = input<ActiveClimbStatus | null>(null);
}
