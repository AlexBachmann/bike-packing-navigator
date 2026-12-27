import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { formatSignedClimbDelta } from '../../data/math/climb-leaderboard-math';
import { UpcomingClimb } from '../../data/models/elevation.model';
import { DistanceUnit } from '../../data/models/settings.model';
import { ClimbWeatherBreakdownComponent } from './climb-weather-breakdown.component';

@Component({
  selector: 'app-climb-card',
  standalone: true,
  imports: [ClimbWeatherBreakdownComponent],
  template: `
    <div
      class="bg-slate-900/80 border rounded-xl p-3.5 transition flex flex-col gap-2.5"
      [class]="cardBorderClass()"
      data-testid="climb-card"
    >
      <!-- Climb Header -->
      <div class="flex items-start justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          @if (climb().status === 'passed') {
            <span
              class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-400 border border-slate-700"
            >
              ✔ PASSED
            </span>
          } @else if (climb().status === 'climbing') {
            <span
              class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/25 text-amber-300 border border-amber-500/50 animate-pulse flex items-center gap-1"
            >
              <span aria-hidden="true">⚡</span> CURRENT CLIMB
            </span>
          } @else {
            <span
              class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-950 text-emerald-300 border border-emerald-800"
            >
              UPCOMING
            </span>
          }

          @if (climb().isIconic) {
            <span
              class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-950/80 text-amber-300 border border-amber-500/60 flex items-center gap-1"
            >
              <span aria-hidden="true">🏔️</span> ICONIC PASS
            </span>
          }

          <span
            class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700"
          >
            {{ climb().state }}
          </span>

          @if (climb().category) {
            <span
              class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-950/90 text-indigo-200 border border-indigo-500/60"
              data-testid="climb-category-badge"
            >
              {{ climb().category }}
            </span>
          }

          @if (climb().fiets_score !== undefined && climb().fiets_score !== null) {
            <span
              class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-800/90 text-cyan-300 border border-slate-700"
              data-testid="climb-fiets-badge"
            >
              FIETS {{ climb().fiets_score!.toFixed(1) }}
            </span>
          }

          @if (climb().difficulty) {
            <span
              class="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase"
              [class]="difficultyClass()"
            >
              {{ climb().difficulty }}
            </span>
          }
        </div>

        <!-- Miniature Profile Sparkline (uniform aspect ratio — avoids distorting circles/text) -->
        @if (climb().miniProfile; as mini) {
          <div
            class="relative flex-1 flex items-center justify-center min-w-[65px] max-w-[170px] sm:max-w-[220px] h-9 sm:h-10 px-1.5 self-center"
            [class]="climb().status === 'passed' ? 'opacity-50' : 'opacity-100'"
            title="Miniature elevation profile"
          >
            <div class="relative max-w-full h-9 sm:h-10" [style.width.px]="mini.width">
              <svg
                [attr.viewBox]="'0 0 ' + mini.width + ' 36'"
                preserveAspectRatio="xMidYMid meet"
                class="w-full h-full overflow-visible"
                role="img"
                aria-label="Miniature climb profile"
              >
                <defs>
                  <linearGradient
                    [id]="'miniSlopeGrad-' + climb().id"
                    x1="0%"
                    y1="0"
                    x2="100%"
                    y2="0"
                  >
                    @for (stop of mini.gradientStops; track $index) {
                      <stop [attr.offset]="stop.offset" [attr.stop-color]="stop.color" />
                    }
                  </linearGradient>

                  <linearGradient [id]="'miniAreaGrad-' + climb().id" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#10b981" stop-opacity="0.32" />
                    <stop offset="60%" stop-color="#059669" stop-opacity="0.12" />
                    <stop offset="100%" stop-color="#022c22" stop-opacity="0.0" />
                  </linearGradient>
                </defs>

                <path
                  [attr.d]="mini.areaPathD"
                  [attr.fill]="'url(#miniAreaGrad-' + climb().id + ')'"
                />
                <path
                  [attr.d]="mini.linePathD"
                  fill="none"
                  [attr.stroke]="'url(#miniSlopeGrad-' + climb().id + ')'"
                  stroke-width="1.2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />

                <circle
                  [attr.cx]="mini.startPoint.x"
                  [attr.cy]="mini.startPoint.y"
                  r="1.4"
                  class="fill-slate-400 opacity-80"
                />
                <circle
                  [attr.cx]="mini.summitPoint.x"
                  [attr.cy]="mini.summitPoint.y"
                  r="2"
                  class="fill-cyan-300 stroke-slate-950 stroke-[0.8]"
                />

                @if (climb().status === 'climbing' && mini.riderDot) {
                  <line
                    [attr.x1]="mini.riderDot.x"
                    [attr.y1]="mini.riderDot.y"
                    [attr.x2]="mini.riderDot.x"
                    [attr.y2]="36"
                    stroke="#38bdf8"
                    stroke-dasharray="1.5,1.5"
                    stroke-width="0.8"
                    opacity="0.7"
                  />
                  <circle
                    [attr.cx]="mini.riderDot.x"
                    [attr.cy]="mini.riderDot.y"
                    r="4"
                    class="fill-cyan-400/30 animate-ping"
                  />
                  <circle
                    [attr.cx]="mini.riderDot.x"
                    [attr.cy]="mini.riderDot.y"
                    r="2"
                    class="fill-cyan-300 stroke-slate-950 stroke-[1]"
                  />
                }

                @if (mini.thunderstormHazardPoint) {
                  <circle
                    [attr.cx]="mini.thunderstormHazardPoint.x"
                    [attr.cy]="mini.thunderstormHazardPoint.y"
                    r="6"
                    class="fill-rose-500/50 animate-ping"
                  />
                  <circle
                    [attr.cx]="mini.thunderstormHazardPoint.x"
                    [attr.cy]="mini.thunderstormHazardPoint.y"
                    r="3.5"
                    class="fill-rose-600 stroke-amber-300 stroke-[0.8]"
                  />
                }
              </svg>

              @if (mini.thunderstormHazardPoint) {
                <span
                  aria-hidden="true"
                  class="absolute pointer-events-none select-none text-[10px] leading-none text-amber-300 -translate-x-1/2 -translate-y-1/2"
                  [style.left.%]="(mini.thunderstormHazardPoint.x / mini.width) * 100"
                  [style.top.%]="(mini.thunderstormHazardPoint.y / 36) * 100"
                >
                  ⚡
                </span>
              }
            </div>
          </div>
        }

        <!-- Summit Elevation & Span -->
        <div class="text-right font-mono shrink-0">
          <div class="font-bold text-white text-xs">
            @if (unit() === 'miles') {
              {{ climb().summitElevationFeet.toLocaleString() }} ft
            } @else {
              {{ climb().summitElevationMeters.toLocaleString() }} m
            }
          </div>
          <div class="text-[10px] text-slate-400">
            @if (unit() === 'miles') {
              Mi {{ climb().startMile.toFixed(1) }} → {{ climb().endMile.toFixed(1) }}
            } @else {
              KM {{ climb().startKm.toFixed(1) }} → {{ climb().endKm.toFixed(1) }}
            }
          </div>
        </div>
      </div>

      <!-- Climb Name & Description/Notes -->
      <div>
        <h4
          class="font-bold text-white text-sm leading-snug flex flex-wrap items-center gap-1.5 break-words"
        >
          <span>{{ climb().name }}</span>
        </h4>

        @if (climb().trailName || climb().parkName || climb().landmark) {
          <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 mt-1">
            @if (climb().trailName) {
              <span class="inline-flex items-center gap-1 text-emerald-400 font-medium">
                <span class="select-none" aria-hidden="true">🌲</span>
                <span>{{ climb().trailName }}</span>
              </span>
            }
            @if (climb().parkName) {
              <span class="inline-flex items-center gap-1 text-slate-400 text-[11px]">
                @if (climb().trailName) {
                  <span class="text-slate-600 select-none" aria-hidden="true">•</span>
                }
                <span><span aria-hidden="true">🏞️ </span>{{ climb().parkName }}</span>
              </span>
            }
            @if (climb().landmark) {
              <span class="inline-flex items-center gap-1 text-sky-400/90 text-[11px]">
                @if (climb().trailName || climb().parkName) {
                  <span class="text-slate-600 select-none" aria-hidden="true">•</span>
                }
                <span><span aria-hidden="true">⛰️ </span>{{ climb().landmark }}</span>
              </span>
            }
          </div>
        }

        @if (climb().notes) {
          <div
            class="mt-2 text-xs text-slate-300/90 leading-relaxed bg-slate-950/60 rounded-lg border-l-2 border-emerald-500/80 pl-3 pr-2.5 py-2 font-sans break-words"
          >
            {{ climb().notes }}
          </div>
        }
      </div>

      <!-- Arrival Weather & Thunderstorm Hazard Section -->
      @if (climb().climbWeather; as weather) {
        @if (weather.hasThunderstormHazard && weather.thunderstormHazard) {
          <div
            class="rounded-xl p-3 bg-gradient-to-r from-rose-950/95 via-red-950/90 to-amber-950/80 border-2 border-rose-500/90 text-rose-100 flex items-start gap-3 shadow-lg shadow-rose-950/50 animate-pulse"
          >
            <span class="text-2xl select-none shrink-0 leading-none mt-0.5" aria-hidden="true"
              >⚡</span
            >
            <div class="flex-1 min-w-0">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <span
                  class="font-bold text-xs uppercase tracking-wider text-rose-300 flex items-center gap-1.5"
                >
                  <span aria-hidden="true">⚠️</span>
                  <span>Thunderstorm Hazard at Arrival</span>
                </span>
                <span
                  class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-900/90 border border-rose-500/80 font-bold text-white shadow-sm"
                >
                  ETA: ~{{ weather.thunderstormHazard.estimatedTimeFormatted }}
                </span>
              </div>
              <p class="text-xs text-rose-200 mt-1 leading-snug font-medium">
                {{ weather.thunderstormHazard.message }}.
              </p>
              <p class="text-[10px] text-rose-300/90 font-mono mt-1 flex items-center gap-1">
                <span aria-hidden="true">⚡</span>
                <span
                  >High lightning exposure hazard above treeline. Plan ascent timing or seek shelter
                  before summiting.</span
                >
              </p>
            </div>
          </div>
        }

        <div
          class="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-950/80 border border-slate-800/90 text-[11px] font-mono"
        >
          <div class="flex flex-wrap items-center gap-2 text-slate-300">
            <span class="text-sm" aria-hidden="true">{{
              weather.summitWeather.weatherAtArrival.weatherIcon
            }}</span>
            <span class="font-semibold text-white">
              Summit at ETA (~{{ weather.estimatedSummitTimeFormatted }}):
            </span>
            <span
              [class]="weather.hasThunderstormHazard ? 'text-rose-400 font-bold' : 'text-slate-300'"
            >
              {{ weather.summitWeather.weatherAtArrival.weatherDescription }},
            </span>
            <span class="font-bold text-emerald-400">
              @if (unit() === 'miles') {
                {{ weather.summitWeather.weatherAtArrival.tempF }}°F
              } @else {
                {{ weather.summitWeather.weatherAtArrival.tempC }}°C
              }
            </span>
            <span class="text-slate-400">
              • <span aria-hidden="true">💨</span>
              @if (unit() === 'miles') {
                {{ weather.summitWeather.weatherAtArrival.windSpeedMph }} mph
              } @else {
                {{ weather.summitWeather.weatherAtArrival.windSpeedKmh }} km/h
              }
              {{ weather.summitWeather.weatherAtArrival.windCardinal }}
            </span>
            <span class="text-slate-400">
              • <span aria-hidden="true">🌧️</span>
              @if (unit() === 'miles') {
                {{ weather.summitWeather.weatherAtArrival.precipitationInches }} in
              } @else {
                {{ weather.summitWeather.weatherAtArrival.precipitationMm }} mm
              }
            </span>
          </div>
          <button
            type="button"
            (click)="onToggleWeather($event)"
            class="text-[10px] text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer shrink-0 transition flex items-center gap-1 ml-auto"
          >
            <span>{{ isWeatherExpanded() ? '▲ Hide breakdown' : '▼ 1 km weather breakdown' }}</span>
          </button>
        </div>

        @if (isWeatherExpanded()) {
          <app-climb-weather-breakdown [kmPoints]="weather.kmPoints" [unit]="unit()" />
        }
      }

      @if (climb().firmness || climb().surface_summary) {
        <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
          @if (climb().firmness) {
            <span
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] border font-mono"
              [class]="firmnessClass()"
            >
              <span aria-hidden="true">🧱</span>
              <span>{{ climb().firmness }}</span>
            </span>
          }
          @if (climb().surface_summary) {
            <span
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] border border-slate-700 bg-slate-950/70 text-slate-300 font-mono"
              data-testid="climb-surface-summary"
            >
              <span aria-hidden="true">🛣️</span>
              <span>{{ climb().surface_summary }}</span>
            </span>
          }
        </div>
      }

      <div
        class="flex flex-wrap items-center gap-1.5 font-mono text-[11px]"
      >
        <span
          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900/90 border border-slate-700/80 text-slate-200"
        >
          <span class="text-xs" aria-hidden="true">⏱️</span>
          <span class="text-slate-400 font-medium">
            {{ climb().status === 'climbing' ? 'Estimated time remaining:' : 'Estimated time:' }}
          </span>
          <span class="font-bold text-amber-400">~{{ climb().estimatedTimeFormatted }}</span>
        </span>

        @if (climb().summitClockTimeFormatted; as etaClock) {
          <span
            class="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-cyan-950/50 border border-cyan-800/60 text-cyan-200 text-[10px]"
            data-testid="summit-eta-clock"
          >
            <span aria-hidden="true">🕐</span>
            <span>Summit ETA ~{{ etaClock }}</span>
          </span>
        }

        @if (isPowerMode()) {
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px]"
            [class]="
              climb().hikeBikeDistanceMeters > 0
                ? 'bg-amber-950/40 border-amber-700/60 text-amber-300'
                : 'bg-emerald-950/30 border-emerald-800/40 text-emerald-400'
            "
          >
            <span class="text-xs" aria-hidden="true">{{
              climb().hikeBikeDistanceMeters > 0 ? '🥾' : '🚴'
            }}</span>
            <span class="opacity-80">
              {{
                climb().status === 'climbing' ? 'Est. hike-a-bike remaining:' : 'Est. hike-a-bike:'
              }}
            </span>
            <span class="font-bold">
              @if (climb().hikeBikeDistanceMeters > 0) {
                {{
                  unit() === 'miles'
                    ? climb().hikeBikeDistanceMiles.toFixed(1) + ' mi'
                    : climb().hikeBikeDistanceKm.toFixed(1) + ' km'
                }}
                • ~{{ climb().hikeBikeTimeFormatted }}
              } @else {
                0 (100% rideable)
              }
            </span>
          </span>
        }
      </div>

      @if (climb().savedPerformance; as saved) {
        <div
          class="rounded-lg px-2.5 py-2 bg-emerald-950/35 border border-emerald-500/45 font-mono text-[11px] space-y-1"
          data-testid="climb-saved-performance"
        >
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <span class="text-[10px] font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1">
              <span aria-hidden="true">🏁</span>
              <span>Your Climb Result</span>
            </span>
            <div class="flex items-center gap-1 text-[9.5px]">
              @if (saved.attemptCount > 1) {
                <span class="px-1.5 py-0.5 rounded bg-emerald-900/70 text-emerald-200 border border-emerald-600/50">
                  BEST OF {{ saved.attemptCount }}
                </span>
              }
              @if (saved.bestAttempt.simulated) {
                <span class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                  SIM
                </span>
              }
              <span class="text-slate-400">{{ formatSavedDate(saved.bestAttempt.completedAtMs) }}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-bold text-emerald-300">{{ saved.bestAttempt.durationFormatted }}</span>
              @if (saved.bestAttempt.rank !== null && saved.bestAttempt.totalRanked !== null) {
                <span
                  class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-500/40 font-bold text-[10px]"
                  data-testid="climb-saved-rank"
                >
                  #{{ saved.bestAttempt.rank.toLocaleString() }} of {{ saved.bestAttempt.totalRanked.toLocaleString() }}
                  @if (saved.bestAttempt.percentileFaster !== null) {
                    (Top {{ topPercentileLabel(saved.bestAttempt.percentileFaster) }}%)
                  }
                </span>
              }
              @if (saved.bestAttempt.recordGapSec !== null) {
                <span class="text-[10px] text-slate-400">
                  {{ formatDelta(saved.bestAttempt.recordGapSec) }} vs #1
                </span>
              }
            </div>
            <div class="text-[10px] text-slate-400">
              {{ saved.bestAttempt.avgSpeedKmh.toFixed(1) }} km/h • {{ saved.bestAttempt.vamMetersPerHour }} m/h VAM
            </div>
          </div>

          @if (saved.attemptCount > 1 && saved.latestAttempt.completedAtMs !== saved.bestAttempt.completedAtMs) {
            <div class="text-[10px] text-slate-400">
              Latest: {{ saved.latestAttempt.durationFormatted }}
              @if (saved.latestAttempt.rank !== null && saved.latestAttempt.totalRanked !== null) {
                (#{{ saved.latestAttempt.rank.toLocaleString() }} of {{ saved.latestAttempt.totalRanked.toLocaleString() }})
              }
            </div>
          }
        </div>
      }

      @if (climb().challenge; as ch) {
        <div
          class="rounded-lg px-2.5 py-2 bg-slate-950/75 border border-slate-800/90 font-mono text-[11px] space-y-1"
          data-testid="climb-alltime-challenge"
        >
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="text-amber-300 font-bold shrink-0" aria-hidden="true">🏆</span>
              <span class="text-amber-300 font-bold shrink-0">#1 Fastest:</span>
              <span class="font-bold text-white shrink-0" data-testid="climb-fastest-time">
                {{ ch.fastestRecord.timeFormatted }}
              </span>
              @if (ch.fastestRecord.riderName) {
                <span class="text-[10px] text-slate-400 truncate">
                  {{ ch.fastestRecord.riderName }} ({{ ch.fastestRecord.year }})
                </span>
              }
            </div>
            <div class="flex items-center gap-2 shrink-0 text-[10px] text-slate-500">
              @if (ch.elapsedFormatted; as elapsedStr) {
                <span class="text-amber-300 font-semibold" data-testid="climb-elapsed-clock">
                  Elapsed {{ elapsedStr }}
                </span>
                <span>•</span>
              }
              <span>{{ ch.totalRanked.toLocaleString() }} all-time</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-1.5" data-testid="climb-chasing-row">
            @if (ch.chasingTarget.isRecordPace) {
              <div class="flex items-center gap-1.5 text-emerald-300 font-bold">
                <span aria-hidden="true">🔥</span>
                <span>On #1 Record Pace!</span>
                <span class="text-[10px] text-emerald-200 font-normal">
                  ({{ formatDelta(ch.chasingTarget.deltaSec) }} vs #1)
                </span>
              </div>
            } @else {
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="text-cyan-300 font-bold shrink-0" aria-hidden="true">🎯</span>
                <span class="text-cyan-300 font-bold shrink-0" data-testid="climb-chasing-rank">
                  Chasing #{{ ch.chasingTarget.rank.toLocaleString() }}:
                </span>
                <span class="font-bold text-white shrink-0" data-testid="climb-chasing-time">
                  {{ ch.chasingTarget.timeFormatted }}
                </span>
                @if (ch.chasingTarget.riderName) {
                  <span class="text-[10px] text-slate-400 truncate">
                    {{ ch.chasingTarget.riderName }} ({{ ch.chasingTarget.year }})
                  </span>
                } @else {
                  <span class="text-[10px] text-slate-500 truncate">
                    of {{ ch.totalRanked.toLocaleString() }}
                  </span>
                }
              </div>
            }

            <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700/80 text-slate-300 shrink-0">
              Proj: <strong class="text-white">{{ ch.projectedTotalFormatted }}</strong>
              @if (!ch.chasingTarget.isRecordPace) {
                <span class="text-amber-300 ml-1">({{ formatDelta(ch.chasingTarget.deltaSec) }})</span>
              }
            </span>
          </div>
        </div>
      }

      <div
        class="grid grid-cols-4 gap-1.5 bg-slate-950/60 p-2 rounded-lg border border-slate-800/80 text-center font-mono text-[10px]"
      >
        <div>
          <span class="text-slate-500 uppercase block text-[8.5px]">Length</span>
          <span class="font-bold text-slate-200">
            @if (unit() === 'miles') {
              {{ climb().lengthMiles.toFixed(1) }} mi
            } @else {
              {{ climb().lengthKm.toFixed(1) }} km
            }
          </span>
        </div>
        <div>
          <span class="text-slate-500 uppercase block text-[8.5px]">Gain</span>
          <span class="font-bold text-amber-400">
            @if (unit() === 'miles') {
              +{{ climb().elevationGainFeet.toLocaleString() }} ft
            } @else {
              +{{ climb().elevationGainMeters.toLocaleString() }} m
            }
          </span>
        </div>
        <div>
          <span class="text-slate-500 uppercase block text-[8.5px]">Avg Grade</span>
          <span class="font-bold" [class]="avgGradeClass()">{{ climb().avgGradePercent }}%</span>
        </div>
        <div>
          <span class="text-slate-500 uppercase block text-[8.5px]">Max Grade</span>
          <span class="font-bold" [class]="maxGradeClass()">{{ climb().maxGradePercent }}%</span>
        </div>
      </div>

      @if (climb().status === 'climbing') {
        <div class="space-y-1">
          <div class="flex justify-between text-[10px] font-mono">
            <span class="text-amber-400 font-bold"
              >Climbing: {{ climb().climbCompletedPercent }}% completed</span
            >
            <span class="text-slate-300 font-semibold">
              @if (unit() === 'miles') {
                {{ climb().distanceToSummitMiles.toFixed(1) }} mi to summit
              } @else {
                {{ climb().distanceToSummitKm.toFixed(1) }} km to summit
              }
              • ~{{ climb().estimatedTimeFormatted }} left
            </span>
          </div>
          <div
            class="w-full bg-slate-950 rounded-full h-1.5 overflow-hidden border border-slate-800"
          >
            <div
              class="bg-amber-400 h-full rounded-full transition-all duration-300"
              [style.width.%]="climb().climbCompletedPercent"
            ></div>
          </div>
        </div>
      }

      <div class="pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs gap-2">
        <div class="flex items-center gap-3 font-mono text-[11px]">
          @if (climb().status === 'upcoming') {
            <div>
              <span class="text-slate-500 text-[9px] uppercase block">Starts In</span>
              <span class="font-semibold text-emerald-400">
                @if (unit() === 'miles') {
                  +{{ climb().distanceToStartMiles.toFixed(1) }} mi
                } @else {
                  +{{ climb().distanceToStartKm.toFixed(1) }} km
                }
              </span>
            </div>
            <div>
              <span class="text-slate-500 text-[9px] uppercase block">Summit Ahead</span>
              <span class="font-semibold text-white">
                @if (unit() === 'miles') {
                  +{{ climb().distanceToSummitMiles.toFixed(1) }} mi
                } @else {
                  +{{ climb().distanceToSummitKm.toFixed(1) }} km
                }
              </span>
            </div>
          } @else if (climb().status === 'climbing') {
            <div>
              <span class="text-slate-500 text-[9px] uppercase block">Remaining Climb</span>
              <span class="font-semibold text-amber-400">
                @if (unit() === 'miles') {
                  +{{ climb().climbRemainingFeet.toLocaleString() }} ft
                } @else {
                  +{{ climb().climbRemainingMeters.toLocaleString() }} m
                }
              </span>
            </div>
          } @else {
            <div>
              <span class="text-slate-500 text-[9px] uppercase block">Summit Passed</span>
              <span class="font-semibold text-slate-400">
                @if (unit() === 'miles') {
                  {{ climb().distanceAgoMiles.toFixed(1) }} mi ago
                } @else {
                  {{ climb().distanceAgoKm.toFixed(1) }} km ago
                }
              </span>
            </div>
          }
        </div>

        <div class="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
          <button
            type="button"
            (click)="onZoomClimb($event)"
            title="Zoom elevation chart to this climb"
            class="px-2 py-1 rounded-lg bg-cyan-950/60 hover:bg-cyan-900/80 border border-cyan-700/70 font-mono text-[10px] text-cyan-200 hover:text-white transition cursor-pointer"
            data-testid="zoom-climb-btn"
          >
            Zoom
          </button>
          <button
            type="button"
            (click)="onExportZwo('erg', $event)"
            title="Export Zwift ERG workout (.zwo)"
            class="px-2 py-1 rounded-lg bg-orange-950/60 hover:bg-orange-900/80 border border-orange-700/70 font-mono text-[10px] text-orange-200 hover:text-white transition cursor-pointer"
            data-testid="export-zwo-erg-btn"
          >
            .zwo
          </button>
          <button
            type="button"
            (click)="onExportZwo('freeride', $event)"
            title="Export Zwift FreeRide gradient simulation (.zwo)"
            class="px-1.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 font-mono text-[9.5px] text-slate-300 hover:text-white transition cursor-pointer"
            data-testid="export-zwo-freeride-btn"
          >
            SIM
          </button>
          <button
            type="button"
            (click)="onJumpBase($event)"
            title="Jump rider to base of climb"
            class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 active:bg-emerald-600/30 border border-slate-700 font-mono text-[10px] text-slate-300 hover:text-white transition cursor-pointer"
          >
            Base ↳
          </button>
          <button
            type="button"
            (click)="onJumpSummit($event)"
            title="Jump rider to summit of climb"
            class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 active:bg-emerald-600/30 border border-slate-700 font-mono text-[10px] text-slate-300 hover:text-white transition cursor-pointer"
          >
            Summit ↳
          </button>
        </div>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class ClimbCardComponent {
  readonly climb = input.required<UpcomingClimb>();
  readonly unit = input<DistanceUnit>('miles');
  readonly isPowerMode = input<boolean>(false);
  readonly isWeatherExpanded = input<boolean>(false);

  readonly jumpToMile = output<number>();
  readonly toggleWeatherBreakdown = output<string>();
  readonly zoomClimb = output<UpcomingClimb>();
  readonly exportZwo = output<{ climb: UpcomingClimb; mode: 'erg' | 'freeride' }>();

  cardBorderClass(): string {
    const status = this.climb().status;
    if (status === 'climbing') return 'border-amber-500/50 bg-amber-950/20 shadow-lg shadow-amber-950/20';
    if (status === 'passed') return 'opacity-60 border-slate-800/60 bg-slate-900/50';
    return 'border-slate-800/90 hover:border-slate-700';
  }

  difficultyClass(): string {
    const d = this.climb().difficulty;
    if (d === 'extreme') return 'bg-rose-950 text-rose-300 border border-rose-800';
    if (d === 'difficult') return 'bg-orange-950 text-orange-300 border border-orange-800';
    return 'bg-yellow-950 text-yellow-300 border border-yellow-800';
  }

  firmnessClass(): string {
    switch (this.climb().tracktype) {
      case 'grade1':
        return 'bg-emerald-950/40 text-emerald-400 border-emerald-800/60';
      case 'grade2':
        return 'bg-amber-950/40 text-amber-400 border-amber-800/60';
      case 'grade3':
        return 'bg-yellow-950/40 text-yellow-400 border-yellow-800/60';
      case 'grade4':
        return 'bg-orange-950/40 text-orange-400 border-orange-800/60';
      case 'grade5':
        return 'bg-rose-950/40 text-rose-400 border-rose-800/60';
      default:
        return 'bg-slate-900/60 text-slate-300 border-slate-700';
    }
  }

  avgGradeClass(): string {
    const g = this.climb().avgGradePercent;
    if (g >= 10) return 'text-rose-400';
    if (g >= 7) return 'text-orange-400';
    if (g >= 5) return 'text-yellow-400';
    return 'text-emerald-400';
  }

  maxGradeClass(): string {
    const g = this.climb().maxGradePercent;
    if (g >= 13) return 'text-rose-400';
    if (g >= 8) return 'text-orange-400';
    return 'text-yellow-400';
  }

  onToggleWeather(event: Event): void {
    event.stopPropagation();
    this.toggleWeatherBreakdown.emit(this.climb().id);
  }

  onJumpBase(event: Event): void {
    event.stopPropagation();
    this.jumpToMile.emit(this.climb().startMile);
  }

  onJumpSummit(event: Event): void {
    event.stopPropagation();
    this.jumpToMile.emit(this.climb().endMile);
  }

  onZoomClimb(event: Event): void {
    event.stopPropagation();
    this.zoomClimb.emit(this.climb());
  }

  onExportZwo(mode: 'erg' | 'freeride', event: Event): void {
    event.stopPropagation();
    this.exportZwo.emit({ climb: this.climb(), mode });
  }

  formatDelta(deltaSec: number): string {
    return formatSignedClimbDelta(deltaSec);
  }

  topPercentileLabel(percentileFaster: number): number {
    return Math.max(1, 100 - percentileFaster);
  }

  formatSavedDate(ms: number): string {
    return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  }
}
