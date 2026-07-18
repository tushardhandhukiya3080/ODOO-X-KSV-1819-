import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, badRequest, conflict, forbidden, notFound } from "../../lib/http.js";
import { orgId, requireAuth, requireRole, userId } from "../../middleware/auth.js";

export const bookingsRouter = Router();
bookingsRouter.use(requireAuth);

const point = z.object({ addr: z.string().min(1), lat: z.number(), lng: z.number() });

const bookSchema = z.object({
  rideId: z.string(),
  seats: z.number().int().min(1).max(8).default(1),
  pickup: point,
  drop: point,
});

// Book N seats. Seat decrement is atomic: a conditional updateMany guards against
// concurrent overbooking, so two racing requests cannot both take the last seat.
bookingsRouter.post(
  "/",
  requireRole("EMPLOYEE"),
  ah(async (req, res) => {
    const b = bookSchema.parse(req.body);

    const booking = await prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: b.rideId } });
      if (!ride || ride.orgId !== orgId(req)) throw notFound("Ride not found");
      if (ride.driverUserId === userId(req)) throw badRequest("You cannot book your own ride");
      if (ride.status !== "OPEN") throw conflict("Ride is not open for booking");

      // Atomic conditional decrement — only succeeds if enough seats remain.
      const dec = await tx.ride.updateMany({
        where: { id: ride.id, availableSeats: { gte: b.seats }, status: "OPEN" },
        data: { availableSeats: { decrement: b.seats } },
      });
      if (dec.count === 0) throw conflict("Not enough seats available");

      const updated = await tx.ride.findUniqueOrThrow({ where: { id: ride.id } });
      if (updated.availableSeats === 0) {
        await tx.ride.update({ where: { id: ride.id }, data: { status: "FULL" } });
      }

      const created = await tx.booking.create({
        data: {
          rideId: ride.id,
          passengerUserId: userId(req),
          seatsBooked: b.seats,
          pickupAddr: b.pickup.addr,
          pickupLat: b.pickup.lat,
          pickupLng: b.pickup.lng,
          dropAddr: b.drop.addr,
          dropLat: b.drop.lat,
          dropLng: b.drop.lng,
          fareAmount: ride.farePerSeat * b.seats,
          status: "CONFIRMED",
        },
      });

      // Ensure a Trip exists for this ride (state machine entry point).
      await tx.trip.upsert({
        where: { rideId: ride.id },
        update: {},
        create: { rideId: ride.id, status: "RIDE_BOOKED" },
      });

      return created;
    });

    res.status(201).json(booking);
  })
);

// My bookings (as passenger).
bookingsRouter.get(
  "/mine",
  ah(async (req, res) => {
    const bookings = await prisma.booking.findMany({
      where: { passengerUserId: userId(req), ride: { orgId: orgId(req) } },
      include: {
        ride: {
          include: {
            vehicle: true,
            driver: { select: { id: true, name: true, phone: true } },
            trip: true,
          },
        },
        payment: true,
      },
      orderBy: { createdAt: "desc" },
    });
    res.json(bookings);
  })
);

bookingsRouter.post(
  "/:id/cancel",
  ah(async (req, res) => {
    const booking = await prisma.booking.findUnique({ where: { id: req.params.id }, include: { ride: true } });
    if (!booking || booking.ride.orgId !== orgId(req)) throw notFound("Booking not found");
    if (booking.passengerUserId !== userId(req)) throw forbidden("Not your booking");
    if (booking.status !== "CONFIRMED") throw badRequest("Booking cannot be cancelled");

    await prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id: booking.id }, data: { status: "CANCELLED" } });
      await tx.ride.update({
        where: { id: booking.rideId },
        data: { availableSeats: { increment: booking.seatsBooked }, status: "OPEN" },
      });
    });
    res.json({ ok: true });
  })
);
