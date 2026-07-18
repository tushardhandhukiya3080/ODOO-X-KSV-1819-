import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, badRequest, forbidden, notFound } from "../../lib/http.js";
import { orgId, requireAuth, userId } from "../../middleware/auth.js";
import { canTransition, isTrackingActive } from "./stateMachine.js";
import { emitTripStatus } from "../../realtime/socket.js";
import type { TripStatus } from "@prisma/client";

export const tripsRouter = Router();
tripsRouter.use(requireAuth);

async function loadTripForUser(tripId: string, uid: string, oid: string) {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    include: {
      ride: {
        include: {
          vehicle: true,
          driver: { select: { id: true, name: true, phone: true, profilePhoto: true } },
          bookings: {
            where: { status: { not: "CANCELLED" } },
            include: { passenger: { select: { id: true, name: true, phone: true } }, payment: true },
          },
        },
      },
      liveLocation: true,
    },
  });
  if (!trip || trip.ride.orgId !== oid) return null;
  const isDriver = trip.ride.driverUserId === uid;
  const isPassenger = trip.ride.bookings.some((b) => b.passengerUserId === uid);
  if (!isDriver && !isPassenger) return null;
  return { trip, isDriver };
}

// My Trips: everything I'm part of, as driver or passenger.
tripsRouter.get(
  "/mine",
  ah(async (req, res) => {
    const uid = userId(req);
    const trips = await prisma.trip.findMany({
      where: {
        ride: {
          orgId: orgId(req),
          OR: [{ driverUserId: uid }, { bookings: { some: { passengerUserId: uid, status: { not: "CANCELLED" } } } }],
        },
      },
      include: {
        ride: {
          include: {
            vehicle: true,
            driver: { select: { id: true, name: true, phone: true } },
            bookings: {
              where: { status: { not: "CANCELLED" } },
              include: { passenger: { select: { id: true, name: true } }, payment: true },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    res.json(
      trips.map((t) => ({
        ...t,
        role: t.ride.driverUserId === uid ? "DRIVER" : "PASSENGER",
        trackingActive: isTrackingActive(t.status),
      }))
    );
  })
);

tripsRouter.get(
  "/:id",
  ah(async (req, res) => {
    const ctx = await loadTripForUser(req.params.id, userId(req), orgId(req));
    if (!ctx) throw notFound("Trip not found");
    const messages = await prisma.message.findMany({
      where: { tripId: ctx.trip.id },
      include: { sender: { select: { id: true, name: true } } },
      orderBy: { sentAt: "asc" },
      take: 200,
    });
    res.json({
      ...ctx.trip,
      role: ctx.isDriver ? "DRIVER" : "PASSENGER",
      trackingActive: isTrackingActive(ctx.trip.status),
      // Only expose live location while tracking is active (privacy).
      liveLocation: isTrackingActive(ctx.trip.status) ? ctx.trip.liveLocation : null,
      messages,
    });
  })
);

const advanceSchema = z.object({ to: z.enum(["TRIP_STARTED", "TRIP_IN_PROGRESS", "TRIP_COMPLETED", "PAYMENT_PENDING"]) });

// Advance the trip through the state machine. Driver-only; transitions enforced.
tripsRouter.post(
  "/:id/advance",
  ah(async (req, res) => {
    const { to } = advanceSchema.parse(req.body);
    const ctx = await loadTripForUser(req.params.id, userId(req), orgId(req));
    if (!ctx) throw notFound("Trip not found");
    if (!ctx.isDriver) throw forbidden("Only the driver can advance the trip");

    const from = ctx.trip.status;
    if (!canTransition(from, to as TripStatus)) {
      throw badRequest(`Illegal transition ${from} → ${to}`);
    }

    const ride = ctx.trip.ride;
    const updated = await prisma.$transaction(async (tx) => {
      if (to === "TRIP_STARTED") {
        await tx.ride.update({ where: { id: ride.id }, data: { status: "STARTED" } });
        // Seed live location at the ride origin so the map has a starting marker.
        await tx.liveLocation.upsert({
          where: { tripId: ctx.trip.id },
          update: { lat: ride.originLat, lng: ride.originLng },
          create: { tripId: ctx.trip.id, lat: ride.originLat, lng: ride.originLng },
        });
        return tx.trip.update({ where: { id: ctx.trip.id }, data: { status: to, startedAt: new Date() } });
      }
      if (to === "TRIP_COMPLETED") {
        await tx.ride.update({ where: { id: ride.id }, data: { status: "COMPLETED" } });
        // Privacy: purge live location the moment the trip completes.
        await tx.liveLocation.deleteMany({ where: { tripId: ctx.trip.id } });
        return tx.trip.update({
          where: { id: ctx.trip.id },
          data: {
            status: to,
            completedAt: new Date(),
            distanceKm: +(ride.routeDistanceM / 1000).toFixed(2),
            durationMin: +(ride.routeDurationS / 60).toFixed(0),
          },
        });
      }
      return tx.trip.update({ where: { id: ctx.trip.id }, data: { status: to } });
    });

    emitTripStatus(ctx.trip.id, updated.status);
    res.json(updated);
  })
);
