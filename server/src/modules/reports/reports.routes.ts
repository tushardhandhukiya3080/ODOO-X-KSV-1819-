import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { ah } from "../../lib/http.js";
import { orgId, requireAuth, requireRole, userId } from "../../middleware/auth.js";

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

interface OrgSettings {
  fuel_cost_per_litre: number;
  cost_per_km: number;
  currency: string;
  co2_per_litre: number;
}

async function getSettings(oid: string): Promise<OrgSettings> {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: oid } });
  return org.settings as unknown as OrgSettings;
}

// Personal insight for the logged-in user (trips they drove or rode, completed).
reportsRouter.get(
  "/summary",
  ah(async (req, res) => {
    const uid = userId(req);
    const s = await getSettings(orgId(req));

    const trips = await prisma.trip.findMany({
      where: {
        status: { in: ["TRIP_COMPLETED", "PAYMENT_PENDING", "PAYMENT_COMPLETED"] },
        ride: {
          orgId: orgId(req),
          OR: [{ driverUserId: uid }, { bookings: { some: { passengerUserId: uid, status: { not: "CANCELLED" } } } }],
        },
      },
      include: { ride: { include: { vehicle: true, bookings: { where: { status: { not: "CANCELLED" } } } } } },
    });

    let totalDistance = 0;
    let fuelLitres = 0;
    let co2SavedKg = 0;
    let moneySaved = 0;

    for (const t of trips) {
      const dist = t.distanceKm || t.ride.routeDistanceM / 1000;
      totalDistance += dist;
      const mileage = t.ride.vehicle.mileageKmpl || 15;
      const litres = dist / mileage;
      fuelLitres += litres;
      const co2PerKm = s.co2_per_litre / mileage;
      const passengers = t.ride.bookings.reduce((a, b) => a + b.seatsBooked, 0);
      // Each shared passenger avoided a solo drive of this distance.
      co2SavedKg += passengers * dist * co2PerKm;
      moneySaved += passengers * dist * s.cost_per_km * 0.5; // rough split saving
    }

    res.json({
      currency: s.currency,
      totalTrips: trips.length,
      totalDistanceKm: +totalDistance.toFixed(1),
      fuelLitres: +fuelLitres.toFixed(2),
      fuelCost: +(fuelLitres * s.fuel_cost_per_litre).toFixed(0),
      co2SavedKg: +co2SavedKg.toFixed(1),
      moneySaved: +moneySaved.toFixed(0),
    });
  })
);

// Completed ride history for the user.
reportsRouter.get(
  "/history",
  ah(async (req, res) => {
    const uid = userId(req);
    const trips = await prisma.trip.findMany({
      where: {
        status: { in: ["TRIP_COMPLETED", "PAYMENT_PENDING", "PAYMENT_COMPLETED"] },
        ride: {
          orgId: orgId(req),
          OR: [{ driverUserId: uid }, { bookings: { some: { passengerUserId: uid, status: { not: "CANCELLED" } } } }],
        },
      },
      include: {
        ride: {
          include: {
            vehicle: true,
            driver: { select: { id: true, name: true } },
            bookings: { where: { status: { not: "CANCELLED" } }, include: { passenger: { select: { id: true, name: true } }, payment: true } },
          },
        },
      },
      orderBy: { completedAt: "desc" },
    });
    res.json(
      trips.map((t) => ({
        id: t.id,
        status: t.status,
        completedAt: t.completedAt,
        distanceKm: t.distanceKm || +(t.ride.routeDistanceM / 1000).toFixed(1),
        durationMin: t.durationMin,
        role: t.ride.driverUserId === uid ? "DRIVER" : "PASSENGER",
        origin: t.ride.originAddr,
        dest: t.ride.destAddr,
        vehicle: t.ride.vehicle.model,
        driver: t.ride.driver,
        participants: t.ride.bookings.map((b) => ({ name: b.passenger.name, paid: b.payment?.status === "PAID", fare: b.fareAmount })),
      }))
    );
  })
);

// Org-wide analytics — COMPANY_ADMIN only.
reportsRouter.get(
  "/org",
  requireRole("COMPANY_ADMIN"),
  ah(async (req, res) => {
    const oid = orgId(req);
    const s = await getSettings(oid);

    const trips = await prisma.trip.findMany({
      where: {
        status: { in: ["TRIP_COMPLETED", "PAYMENT_PENDING", "PAYMENT_COMPLETED"] },
        ride: { orgId: oid },
      },
      include: { ride: { include: { vehicle: true, bookings: { where: { status: { not: "CANCELLED" } } } } } },
    });

    let totalDistance = 0;
    let fuelLitres = 0;
    let co2Saved = 0;
    const perVehicle = new Map<string, { model: string; reg: string; trips: number; distance: number; fuelCost: number; litres: number }>();
    const trend: { date: string; efficiencyKmPerL: number; distance: number }[] = [];

    for (const t of trips) {
      const dist = t.distanceKm || t.ride.routeDistanceM / 1000;
      const mileage = t.ride.vehicle.mileageKmpl || 15;
      const litres = dist / mileage;
      totalDistance += dist;
      fuelLitres += litres;
      const passengers = t.ride.bookings.reduce((a, b) => a + b.seatsBooked, 0);
      co2Saved += passengers * dist * (s.co2_per_litre / mileage);

      const key = t.ride.vehicleId;
      const cur = perVehicle.get(key) ?? {
        model: t.ride.vehicle.model,
        reg: t.ride.vehicle.registrationNumber,
        trips: 0,
        distance: 0,
        fuelCost: 0,
        litres: 0,
      };
      cur.trips += 1;
      cur.distance += dist;
      cur.litres += litres;
      cur.fuelCost += litres * s.fuel_cost_per_litre;
      perVehicle.set(key, cur);

      const date = (t.completedAt ?? t.createdAt).toISOString().slice(0, 10);
      const existing = trend.find((x) => x.date === date);
      if (existing) {
        existing.distance += dist;
      } else {
        trend.push({ date, distance: dist, efficiencyKmPerL: mileage });
      }
    }

    const totalEmployees = await prisma.user.count({ where: { orgId: oid, role: "EMPLOYEE" } });
    const activeParticipants = await prisma.user.count({
      where: {
        orgId: oid,
        role: "EMPLOYEE",
        OR: [{ offeredRides: { some: {} } }, { bookings: { some: {} } }],
      },
    });

    res.json({
      currency: s.currency,
      totals: {
        trips: trips.length,
        distanceKm: +totalDistance.toFixed(1),
        fuelLitres: +fuelLitres.toFixed(2),
        fuelCost: +(fuelLitres * s.fuel_cost_per_litre).toFixed(0),
        costPerKm: s.cost_per_km,
        co2SavedKg: +co2Saved.toFixed(1),
        participationPct: totalEmployees ? +((activeParticipants / totalEmployees) * 100).toFixed(0) : 0,
        totalEmployees,
        activeParticipants,
      },
      perVehicle: [...perVehicle.values()].map((v) => ({
        model: v.model,
        reg: v.reg,
        trips: v.trips,
        distanceKm: +v.distance.toFixed(1),
        fuelCost: +v.fuelCost.toFixed(0),
        efficiencyKmPerL: +(v.distance / (v.litres || 1)).toFixed(1),
      })),
      trend: trend.sort((a, b) => a.date.localeCompare(b.date)),
    });
  })
);
