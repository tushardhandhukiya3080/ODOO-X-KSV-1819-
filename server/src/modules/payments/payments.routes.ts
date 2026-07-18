import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, badRequest, forbidden, notFound } from "../../lib/http.js";
import { orgId, requireAuth, userId } from "../../middleware/auth.js";
import { env } from "../../config/env.js";
import { razorpayClient, verifySignature } from "./razorpay.js";
import { emitTripStatus } from "../../realtime/socket.js";

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);

async function loadBookingForPassenger(bookingId: string, uid: string, oid: string) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { ride: { include: { trip: true, driver: true } }, payment: true },
  });
  if (!booking || booking.ride.orgId !== oid) return null;
  if (booking.passengerUserId !== uid) return null;
  return booking;
}

// After a booking is paid, mark its trip PAYMENT_PENDING → PAYMENT_COMPLETED
// once every confirmed booking on the ride is paid.
async function reconcileTripPayment(tripId: string | undefined, rideId: string) {
  if (!tripId) return;
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) return;

  const bookings = await prisma.booking.findMany({
    where: { rideId, status: { not: "CANCELLED" } },
    include: { payment: true },
  });
  const allPaid = bookings.length > 0 && bookings.every((b) => b.payment?.status === "PAID");

  if (trip.status === "TRIP_COMPLETED") {
    await prisma.trip.update({ where: { id: trip.id }, data: { status: "PAYMENT_PENDING" } });
    emitTripStatus(trip.id, "PAYMENT_PENDING");
  }
  if (allPaid) {
    await prisma.trip.update({ where: { id: trip.id }, data: { status: "PAYMENT_COMPLETED" } });
    await prisma.booking.updateMany({ where: { rideId, status: "CONFIRMED" }, data: { status: "COMPLETED" } });
    emitTripStatus(trip.id, "PAYMENT_COMPLETED");
  }
}

// Credit the driver's wallet when a passenger pays via wallet/card/upi.
async function creditDriver(driverUserId: string, amount: number, ref: string) {
  const wallet = await prisma.wallet.upsert({
    where: { userId: driverUserId },
    update: {},
    create: { userId: driverUserId, balance: 0 },
  });
  await prisma.walletTransaction.create({ data: { walletId: wallet.id, type: "CREDIT", amount, ref } });
  await prisma.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: amount } } });
}

const payedSchema = z.object({ method: z.enum(["CASH", "CARD", "UPI", "WALLET"]) });

// Initiate payment for a booking.
//  - CASH   → recorded as paid (collected in person)
//  - WALLET → debit passenger, credit driver, paid instantly
//  - CARD/UPI → create a Razorpay order; client runs checkout, then /verify
paymentsRouter.post(
  "/booking/:bookingId",
  ah(async (req, res) => {
    const { method } = payedSchema.parse(req.body);
    const booking = await loadBookingForPassenger(req.params.bookingId, userId(req), orgId(req));
    if (!booking) throw notFound("Booking not found");
    if (booking.payment?.status === "PAID") throw badRequest("Already paid");

    const amount = booking.fareAmount;

    if (method === "CASH") {
      await prisma.payment.upsert({
        where: { bookingId: booking.id },
        update: { method, status: "PAID" },
        create: { bookingId: booking.id, method, status: "PAID", amount },
      });
      await reconcileTripPayment(booking.ride.trip?.id, booking.rideId);
      return res.json({ status: "PAID", method });
    }

    if (method === "WALLET") {
      const wallet = await prisma.wallet.upsert({
        where: { userId: userId(req) },
        update: {},
        create: { userId: userId(req), balance: 0 },
      });
      if (wallet.balance < amount) throw badRequest("Insufficient wallet balance");

      await prisma.$transaction(async (tx) => {
        await tx.walletTransaction.create({
          data: { walletId: wallet.id, type: "DEBIT", amount, ref: `Ride fare (${booking.id.slice(-6)})` },
        });
        await tx.wallet.update({ where: { id: wallet.id }, data: { balance: { decrement: amount } } });
        await tx.payment.upsert({
          where: { bookingId: booking.id },
          update: { method, status: "PAID" },
          create: { bookingId: booking.id, method, status: "PAID", amount },
        });
      });
      await creditDriver(booking.ride.driverUserId, amount, `Ride earning (${booking.id.slice(-6)})`);
      await reconcileTripPayment(booking.ride.trip?.id, booking.rideId);
      return res.json({ status: "PAID", method, balance: wallet.balance - amount });
    }

    // CARD / UPI → Razorpay order
    const rp = razorpayClient();
    if (!rp) {
      throw badRequest("Razorpay test keys are not configured on the server (set RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET)");
    }
    const order = await rp.orders.create({
      amount: Math.round(amount * 100), // paise
      currency: "INR",
      receipt: `bk_${booking.id.slice(-10)}`,
    });
    await prisma.payment.upsert({
      where: { bookingId: booking.id },
      update: { method, status: "PENDING", razorpayOrderId: order.id },
      create: { bookingId: booking.id, method, status: "PENDING", amount, razorpayOrderId: order.id },
    });
    res.json({
      status: "ORDER_CREATED",
      keyId: env.razorpay.keyId,
      order: { id: order.id, amount: order.amount, currency: order.currency },
      bookingId: booking.id,
    });
  })
);

const verifySchema = z.object({
  bookingId: z.string(),
  razorpay_order_id: z.string(),
  razorpay_payment_id: z.string(),
  razorpay_signature: z.string(),
});

// Verify Razorpay signature server-side, then mark paid.
paymentsRouter.post(
  "/verify",
  ah(async (req, res) => {
    const b = verifySchema.parse(req.body);
    const booking = await loadBookingForPassenger(b.bookingId, userId(req), orgId(req));
    if (!booking) throw notFound("Booking not found");

    const ok = verifySignature(b.razorpay_order_id, b.razorpay_payment_id, b.razorpay_signature);
    if (!ok) {
      await prisma.payment.updateMany({ where: { bookingId: booking.id }, data: { status: "FAILED" } });
      throw forbidden("Payment signature verification failed");
    }

    await prisma.payment.update({
      where: { bookingId: booking.id },
      data: { status: "PAID", razorpayPaymentId: b.razorpay_payment_id },
    });
    await creditDriver(booking.ride.driverUserId, booking.fareAmount, `Ride earning (${booking.id.slice(-6)})`);
    await reconcileTripPayment(booking.ride.trip?.id, booking.rideId);
    res.json({ status: "PAID" });
  })
);
