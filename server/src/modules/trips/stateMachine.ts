import type { TripStatus } from "@prisma/client";

// Enforced transitions. Any transition not listed is rejected server-side.
export const TRIP_TRANSITIONS: Record<TripStatus, TripStatus[]> = {
  RIDE_BOOKED: ["TRIP_STARTED"],
  TRIP_STARTED: ["TRIP_IN_PROGRESS"],
  TRIP_IN_PROGRESS: ["TRIP_COMPLETED"],
  TRIP_COMPLETED: ["PAYMENT_PENDING"],
  PAYMENT_PENDING: ["PAYMENT_COMPLETED"],
  PAYMENT_COMPLETED: [],
};

export function canTransition(from: TripStatus, to: TripStatus): boolean {
  return TRIP_TRANSITIONS[from]?.includes(to) ?? false;
}

// Live location may only be shared while the trip is on the road.
export function isTrackingActive(status: TripStatus): boolean {
  return status === "TRIP_STARTED" || status === "TRIP_IN_PROGRESS";
}
