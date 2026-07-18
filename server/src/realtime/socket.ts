import type { Server as HttpServer } from "http";
import { Server as IOServer, type Socket } from "socket.io";
import { env } from "../config/env.js";
import { verifyAccess, type JwtClaims } from "../lib/jwt.js";
import { prisma } from "../lib/prisma.js";
import { isTrackingActive } from "../modules/trips/stateMachine.js";

let io: IOServer | null = null;

interface AuthedSocket extends Socket {
  claims?: JwtClaims;
}

// Confirm the socket's user is a participant (driver or passenger) of the trip,
// all within their own org. Returns the trip or null.
async function participantTrip(tripId: string, claims: JwtClaims) {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    include: { ride: { include: { bookings: true } } },
  });
  if (!trip) return null;
  if (trip.ride.orgId !== claims.orgId) return null;
  const isDriver = trip.ride.driverUserId === claims.sub;
  const isPassenger = trip.ride.bookings.some(
    (b) => b.passengerUserId === claims.sub && b.status !== "CANCELLED"
  );
  if (!isDriver && !isPassenger) return null;
  return { trip, isDriver };
}

export function initSocket(server: HttpServer): IOServer {
  io = new IOServer(server, {
    cors: { origin: env.clientOrigin, methods: ["GET", "POST"] },
  });

  // Authenticate every socket via JWT in the handshake.
  io.use((socket: AuthedSocket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error("Missing token"));
    try {
      socket.claims = verifyAccess(token);
      next();
    } catch {
      next(new Error("Invalid token"));
    }
  });

  io.on("connection", (socket: AuthedSocket) => {
    const claims = socket.claims!;

    socket.on("trip:join", async (tripId: string, ack?: (ok: boolean) => void) => {
      const ctx = await participantTrip(tripId, claims);
      if (!ctx) return ack?.(false);
      socket.join(roomFor(tripId));
      // Send current live location (if tracking active) to the newcomer.
      if (isTrackingActive(ctx.trip.status)) {
        const loc = await prisma.liveLocation.findUnique({ where: { tripId } });
        if (loc) socket.emit("location:update", loc);
      }
      ack?.(true);
    });

    // Driver streams coordinates while the trip is on the road.
    socket.on(
      "location:update",
      async (payload: { tripId: string; lat: number; lng: number; heading?: number; speed?: number }) => {
        const ctx = await participantTrip(payload.tripId, claims);
        if (!ctx || !ctx.isDriver) return; // only the driver may emit location
        if (!isTrackingActive(ctx.trip.status)) return; // privacy: only during active trip

        const loc = await prisma.liveLocation.upsert({
          where: { tripId: payload.tripId },
          update: { lat: payload.lat, lng: payload.lng, heading: payload.heading ?? 0, speed: payload.speed ?? 0 },
          create: {
            tripId: payload.tripId,
            lat: payload.lat,
            lng: payload.lng,
            heading: payload.heading ?? 0,
            speed: payload.speed ?? 0,
          },
        });
        io!.to(roomFor(payload.tripId)).emit("location:update", loc);
      }
    );

    // In-trip chat.
    socket.on("chat:send", async (payload: { tripId: string; body: string }) => {
      const ctx = await participantTrip(payload.tripId, claims);
      if (!ctx) return;
      const body = String(payload.body ?? "").slice(0, 1000).trim();
      if (!body) return;
      const msg = await prisma.message.create({
        data: { tripId: payload.tripId, senderId: claims.sub, body },
        include: { sender: { select: { id: true, name: true } } },
      });
      io!.to(roomFor(payload.tripId)).emit("chat:message", {
        id: msg.id,
        tripId: msg.tripId,
        body: msg.body,
        sentAt: msg.sentAt,
        sender: msg.sender,
      });
    });
  });

  return io;
}

const roomFor = (tripId: string) => `trip:${tripId}`;

// Broadcast a trip status change to everyone in the room (called from REST layer).
export function emitTripStatus(tripId: string, status: string) {
  io?.to(roomFor(tripId)).emit("trip:status", { tripId, status });
}
