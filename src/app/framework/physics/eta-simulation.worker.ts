/// <reference lib="webworker" />

import {
  simulateRouteSegmentsCore,
  type CoreTrackPointTuple,
  type EmpiricalSimulationConfig,
  type WeatherGridPoint
} from '../../data/math/pacing-simulation-core';
import type { SimulationContext, SurfaceInterval } from '../../data/models/physics.model';

export type EtaWorkerRequest =
  | {
      type: 'SET_ROUTE_DATA';
      trackPoints: CoreTrackPointTuple[];
      smoothedElevations: number[];
      surfaceIntervals: SurfaceInterval[];
    }
  | {
      type: 'SIMULATE';
      requestId: number;
      startKm: number;
      maxDistanceKm: number;
      context: SimulationContext;
      calibration: number;
      fatigueDriftEnabled: boolean;
      empirical: EmpiricalSimulationConfig | null;
      weatherGrid: WeatherGridPoint[] | null;
    };

let cachedTrackPoints: CoreTrackPointTuple[] = [];
let cachedSmoothedElevations: number[] = [];
let cachedSurfaceIntervals: SurfaceInterval[] = [];

addEventListener('message', ({ data }: MessageEvent<EtaWorkerRequest>) => {
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SET_ROUTE_DATA') {
    cachedTrackPoints = data.trackPoints || [];
    cachedSmoothedElevations = data.smoothedElevations || [];
    cachedSurfaceIntervals = data.surfaceIntervals || [];
    return;
  }

  if (data.type === 'SIMULATE') {
    try {
      const segments = simulateRouteSegmentsCore({
        trackPoints: cachedTrackPoints,
        smoothedElevations: cachedSmoothedElevations,
        surfaceIntervals: cachedSurfaceIntervals,
        startKm: data.startKm,
        maxDistanceKm: data.maxDistanceKm,
        context: data.context,
        calibration: data.calibration,
        fatigueDriftEnabled: data.fatigueDriftEnabled,
        empirical: data.empirical,
        weatherGrid: data.weatherGrid
      });
      postMessage({ type: 'RESULT', requestId: data.requestId, segments });
    } catch (err) {
      postMessage({
        type: 'ERROR',
        requestId: data.requestId,
        message: err instanceof Error ? err.message : 'Worker simulation failed'
      });
    }
  }
});
