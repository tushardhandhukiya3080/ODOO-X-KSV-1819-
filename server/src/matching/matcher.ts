import { decodePolyline, distancePointToPath, haversine, type LatLng } from "../maps/geo.js";

export interface MatchInput {
  origin: LatLng;
  dest: LatLng;
  departure: Date;
  seats: number;
}

export interface RideCandidate {
  id: string;
  routePolyline: string;
  departureTime: Date;
  availableSeats: number;
  origin: LatLng;
  dest: LatLng;
}

export interface MatchScore {
  rideId: string;
  score: number; // 0..1
  routeOverlapRatio: number;
  timeProximity: number;
  seatOk: boolean;
  detourKm: number;
  reasons: string[];
}

// Tunable weights
const W = { overlap: 0.5, time: 0.25, seats: 0.15, detour: 0.1 };
const CORRIDOR_M = 1500; // how close a point must be to the driver route to count as "on corridor"
const TIME_WINDOW_MIN = 60; // full credit within this many minutes
const MAX_DETOUR_KM = 8; // detour beyond this scores ~0

function corridorOverlap(passengerPath: LatLng[], driverPath: LatLng[]): number {
  if (passengerPath.length === 0 || driverPath.length === 0) return 0;
  let inside = 0;
  for (const p of passengerPath) {
    if (distancePointToPath(p, driverPath) <= CORRIDOR_M) inside++;
  }
  return inside / passengerPath.length;
}

// Sample points along the straight passenger origin→dest so overlap is measured
// along the whole intended trip, not just its endpoints.
function samplePath(from: LatLng, to: LatLng, n = 12): LatLng[] {
  const pts: LatLng[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push({ lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t });
  }
  return pts;
}

function timeProximity(searchTime: Date, rideTime: Date): number {
  const diffMin = Math.abs(rideTime.getTime() - searchTime.getTime()) / 60000;
  if (diffMin >= TIME_WINDOW_MIN) return 0;
  return 1 - diffMin / TIME_WINDOW_MIN;
}

export function scoreRide(input: MatchInput, ride: RideCandidate): MatchScore {
  const driverPath = decodePolyline(ride.routePolyline);
  const passengerPath = samplePath(input.origin, input.dest);

  const overlap = corridorOverlap(passengerPath, driverPath);
  const time = timeProximity(input.departure, ride.departureTime);
  const seatOk = ride.availableSeats >= input.seats;

  // Detour: how far the passenger pickup + drop sit off the driver's route.
  const pickupOff = distancePointToPath(input.origin, driverPath);
  const dropOff = distancePointToPath(input.dest, driverPath);
  const detourKm = (pickupOff + dropOff) / 1000;
  const detourScore = Math.max(0, 1 - detourKm / MAX_DETOUR_KM);

  const seatScore = seatOk ? 1 : 0;

  const score =
    W.overlap * overlap +
    W.time * time +
    W.seats * seatScore +
    W.detour * detourScore;

  const reasons: string[] = [];
  reasons.push(`${Math.round(overlap * 100)}% route overlap`);
  const diffMin = Math.round(Math.abs(ride.departureTime.getTime() - input.departure.getTime()) / 60000);
  reasons.push(`departs ${diffMin} min from your time`);
  reasons.push(seatOk ? `${ride.availableSeats} seats free` : `only ${ride.availableSeats} seats`);
  reasons.push(`~${detourKm.toFixed(1)} km detour`);

  return { rideId: ride.id, score, routeOverlapRatio: overlap, timeProximity: time, seatOk, detourKm, reasons };
}

export function rankRides(input: MatchInput, rides: RideCandidate[]): MatchScore[] {
  return rides
    .map((r) => scoreRide(input, r))
    // keep only rides with real corridor overlap and enough seats
    .filter((s) => s.routeOverlapRatio >= 0.35 && s.seatOk)
    .sort((a, b) => b.score - a.score);
}

export { haversine };
