/**
 * Travel Time Estimation Utility
 *
 * Provides realistic travel time estimates based on coordinates
 * without requiring the Google Distance Matrix API.
 *
 * Uses empirical road factors and speed estimates based on research:
 * - Urban areas: 1.3-1.4x straight-line distance (grid patterns, traffic)
 * - Suburban: 1.2-1.3x (more direct routes)
 * - Walking: Additional factor for pedestrian paths
 */

import { type Coordinates } from "./geo";
import {
  calculateHaversineDistance as calcHaversine,
  estimateRoadDistance,
  getAverageSpeed,
} from "@/lib/math/distance";
import { formatDuration } from "@/lib/datetime/duration";

export type { Coordinates };

export interface TravelEstimate {
  mode: "WALKING" | "DRIVING" | "TRANSIT";
  distanceMeters: number;
  durationSeconds: number;
  distanceText: string;
  durationText: string;
  isEstimate: true;
}

/**
 * Calculate straight-line distance using Haversine formula
 * @returns Distance in meters
 */
export function calculateHaversineDistance(
  origin: Coordinates,
  destination: Coordinates
): number {
  return calcHaversine(origin, destination, "m");
}

/**
 * Estimate walking path distance from straight-line
 * Walking paths are often more direct than driving routes
 * but still not straight lines
 */
function estimateWalkingDistance(straightLineMeters: number): number {
  // Walking paths are typically 1.15-1.25x straight line
  // (can use shortcuts, pedestrian paths, etc.)
  const factor = straightLineMeters < 1000 ? 1.15 : 1.2;
  return Math.round(straightLineMeters * factor);
}

/**
 * Determine optimal travel mode based on distance
 * Walk if under 1.2km straight-line (about 15-20 min walk)
 */
export function determineOptimalMode(
  origin: Coordinates,
  destination: Coordinates
): "WALKING" | "DRIVING" {
  const straightLine = calculateHaversineDistance(origin, destination);
  // Walk if under 1.2km (roughly 15-20 min comfortable walk)
  return straightLine < 1200 ? "WALKING" : "DRIVING";
}

/** A distance in metres for display: "850 m" below a kilometre, "3.4 km" from one. */
export function formatMetricDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}


/** A hop longer than this, in a city, is a trip out of town: a taxi or a train, so it stays a drive. */
export const TRANSIT_MAX_METERS = 15_000;
/** Getting to the stop or station, waiting, and the walk at the other end. */
const TRANSIT_ACCESS_MINUTES = 10;
/** The metro, tram or bus between those, its stops included. */
const TRANSIT_KMH = 22;

/**
 * Estimate travel time between two coordinates
 * Returns realistic estimates without requiring an API call
 *
 * `transit`: in a city a visitor gets around by public transport (lib/trip/transit-cities.ts), a hop of more than a
 * walk and up to TRANSIT_MAX_METERS goes by it instead of by car.
 */
export function estimateTravelTime(
  origin: Coordinates,
  destination: Coordinates,
  preferredMode?: "WALKING" | "DRIVING" | "AUTO",
  options: { transit?: boolean } = {}
): TravelEstimate {
  // Calculate straight-line distance
  const straightLineDistance = calculateHaversineDistance(origin, destination);

  // Determine mode
  const mode: "WALKING" | "DRIVING" =
    preferredMode && preferredMode !== "AUTO"
      ? preferredMode
      : determineOptimalMode(origin, destination);

  if (options.transit && (!preferredMode || preferredMode === "AUTO") && mode === "DRIVING" && straightLineDistance <= TRANSIT_MAX_METERS) {
    const rideDistance = estimateRoadDistance(straightLineDistance);
    const minutes = TRANSIT_ACCESS_MINUTES + (rideDistance / 1000 / TRANSIT_KMH) * 60;
    return {
      mode: "TRANSIT",
      distanceMeters: rideDistance,
      durationSeconds: Math.round(minutes * 60),
      distanceText: formatMetricDistance(rideDistance),
      durationText: formatDuration(minutes),
      isEstimate: true,
    };
  }

  // Estimate actual travel distance
  const travelDistance = mode === "WALKING"
    ? estimateWalkingDistance(straightLineDistance)
    : estimateRoadDistance(straightLineDistance);

  // Calculate duration based on average speed
  const avgSpeedKmh = getAverageSpeed(mode, travelDistance);
  const avgSpeedMs = avgSpeedKmh * 1000 / 3600; // Convert to m/s
  const durationSeconds = Math.round(travelDistance / avgSpeedMs);

  // Add buffer time for walking (crossings) or driving (traffic lights, parking)
  const bufferSeconds = mode === "WALKING"
    ? Math.round(travelDistance / 200) * 15 // ~15s per 200m for crossings
    : Math.round(travelDistance / 500) * 30; // ~30s per 500m for lights/turns

  const totalDurationSeconds = durationSeconds + bufferSeconds;

  return {
    mode,
    distanceMeters: travelDistance,
    durationSeconds: totalDurationSeconds,
    distanceText: formatMetricDistance(travelDistance),
    durationText: formatDuration(totalDurationSeconds / 60),
    isEstimate: true,
  };
}

