import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, badRequest, forbidden, notFound } from "../../lib/http.js";
import { orgId, requireAuth, requireRole, userId } from "../../middleware/auth.js";
import { maps } from "../../maps/mapsAdapter.js";
import { rankRides, type RideCandidate } from "../../matching/matcher.js";

export const ridesRouter = Router();
ridesRouter.use(requireAuth);

const point = z.object({ addr: z.string().min(1), lat: z.number(), lng: z.number() });

// Route preview for the confirmation screen (offer OR find).
ridesRouter.post(
  "/preview-route",
  ah(async (req, res) => {
    const b = z.object({ origin: point, dest: point }).parse(req.body);
    const route = await maps.getRoute(
      { lat: b.origin.lat, lng: b.origin.lng },
      { lat: b.dest.lat, lng: b.dest.lng }
    );
    res.json({
      polyline: route.polyline,
      distanceKm: +(route.distanceM / 1000).toFixed(2),
      durationMin: +(route.durationS / 60).toFixed(0),
      coordinates: route.coordinates,
    });
  })
);

const offerSchema = z.object({
  vehicleId: z.string(),
  origin: point,
  dest: point,
  departureTime: z.string().datetime(),
  totalSeats: z.number().int().min(1).max(8),
  farePerSeat: z.number().min(0),
  isRecurring: z.boolean().default(false),
  recurrenceRule: z.string().optional(),
});

// Offer (publish) a ride — EMPLOYEE only, and blocked without a vehicle.
ridesRouter.post(
  "/",
  requireRole("EMPLOYEE"),
  ah(async (req, res) => {
    const b = offerSchema.parse(req.body);
    const vehicle = await prisma.vehicle.findUnique({ where: { id: b.vehicleId } });
    if (!vehicle || vehicle.orgId !== orgId(req)) throw notFound("Vehicle not found");
    if (vehicle.ownerUserId !== userId(req)) throw forbidden("Not your vehicle");
    if (!vehicle.active) throw badRequest("Vehicle is inactive");
    if (b.totalSeats > vehicle.seatingCapacity)
      throw badRequest(`Seats exceed vehicle capacity (${vehicle.seatingCapacity})`);

    const route = await maps.getRoute(
      { lat: b.origin.lat, lng: b.origin.lng },
      { lat: b.dest.lat, lng: b.dest.lng }
    );

    const ride = await prisma.ride.create({
      data: {
        orgId: orgId(req),
        driverUserId: userId(req),
        vehicleId: vehicle.id,
        originAddr: b.origin.addr,
        originLat: b.origin.lat,
        originLng: b.origin.lng,
        destAddr: b.dest.addr,
        destLat: b.dest.lat,
        destLng: b.dest.lng,
        routePolyline: route.polyline,
        routeDistanceM: route.distanceM,
        routeDurationS: route.durationS,
        departureTime: new Date(b.departureTime),
        totalSeats: b.totalSeats,
        availableSeats: b.totalSeats,
        farePerSeat: b.farePerSeat,
        isRecurring: b.isRecurring,
        recurrenceRule: b.recurrenceRule,
        status: "OPEN",
      },
    });
    res.status(201).json(ride);
  })
);

// Rides I am offering (as driver).
ridesRouter.get(
  "/mine",
  ah(async (req, res) => {
    const rides = await prisma.ride.findMany({
      where: { orgId: orgId(req), driverUserId: userId(req) },
      include: { vehicle: true, bookings: { include: { passenger: { select: { id: true, name: true } } } }, trip: true },
      orderBy: { departureTime: "desc" },
    });
    res.json(rides);
  })
);

ridesRouter.get(
  "/:id",
  ah(async (req, res) => {
    const ride = await prisma.ride.findUnique({
      where: { id: req.params.id },
      include: {
        vehicle: true,
        driver: { select: { id: true, name: true, phone: true, profilePhoto: true } },
        bookings: true,
        trip: true,
      },
    });
    if (!ride || ride.orgId !== orgId(req)) throw notFound("Ride not found");
    res.json(ride);
  })
);

const searchSchema = z.object({
  origin: point,
  dest: point,
  departureTime: z.string().datetime(),
  seats: z.number().int().min(1).max(8).default(1),
});

// Find a ride: intelligent matching (corridor overlap + time window + seats).
ridesRouter.post(
  "/search",
  ah(async (req, res) => {
    const b = searchSchema.parse(req.body);
    const departure = new Date(b.departureTime);

    // Candidate pool: same org, OPEN, in-org, with seats, departing within a day of the target.
    const dayMs = 24 * 60 * 60 * 1000;
    const candidates = await prisma.ride.findMany({
      where: {
        orgId: orgId(req),
        status: "OPEN",
        availableSeats: { gte: b.seats },
        driverUserId: { not: userId(req) }, // don't match your own ride
        departureTime: { gte: new Date(departure.getTime() - dayMs), lte: new Date(departure.getTime() + dayMs) },
      },
      include: {
        vehicle: true,
        driver: { select: { id: true, name: true, phone: true, profilePhoto: true } },
      },
    });

    const rideCandidates: RideCandidate[] = candidates.map((r) => ({
      id: r.id,
      routePolyline: r.routePolyline,
      departureTime: r.departureTime,
      availableSeats: r.availableSeats,
      origin: { lat: r.originLat, lng: r.originLng },
      dest: { lat: r.destLat, lng: r.destLng },
    }));

    const ranked = rankRides(
      { origin: { lat: b.origin.lat, lng: b.origin.lng }, dest: { lat: b.dest.lat, lng: b.dest.lng }, departure, seats: b.seats },
      rideCandidates
    );

    const byId = new Map(candidates.map((c) => [c.id, c]));
    const results = ranked.map((s) => {
      const r = byId.get(s.rideId)!;
      return {
        ride: {
          id: r.id,
          originAddr: r.originAddr,
          destAddr: r.destAddr,
          originLat: r.originLat,
          originLng: r.originLng,
          destLat: r.destLat,
          destLng: r.destLng,
          routePolyline: r.routePolyline,
          departureTime: r.departureTime,
          availableSeats: r.availableSeats,
          totalSeats: r.totalSeats,
          farePerSeat: r.farePerSeat,
          distanceKm: +(r.routeDistanceM / 1000).toFixed(1),
          driver: r.driver,
          vehicle: { model: r.vehicle.model, registrationNumber: r.vehicle.registrationNumber, fuelType: r.vehicle.fuelType, type: r.vehicle.type },
        },
        match: {
          score: +(s.score * 100).toFixed(0),
          routeOverlapPct: +(s.routeOverlapRatio * 100).toFixed(0),
          detourKm: +s.detourKm.toFixed(1),
          reasons: s.reasons,
        },
      };
    });

    res.json({ count: results.length, results });
  })
);
