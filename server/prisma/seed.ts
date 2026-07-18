import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { maps } from "../src/maps/mapsAdapter.js";

const prisma = new PrismaClient();

// ── Real Bengaluru points so OSRM routing + corridor matching are meaningful ──
const P = {
  whitefield: { addr: "Whitefield, Bengaluru", lat: 12.9698, lng: 77.75 },
  marathahalli: { addr: "Marathahalli, Bengaluru", lat: 12.9569, lng: 77.7011 },
  indiranagar: { addr: "Indiranagar, Bengaluru", lat: 12.9719, lng: 77.6412 },
  mgRoad: { addr: "MG Road, Bengaluru", lat: 12.9756, lng: 77.6068 },
  koramangala: { addr: "Koramangala, Bengaluru", lat: 12.9352, lng: 77.6245 },
  electronicCity: { addr: "Electronic City, Bengaluru", lat: 12.8452, lng: 77.6602 },
  silkBoard: { addr: "Silk Board, Bengaluru", lat: 12.9172, lng: 77.6228 },
  hebbal: { addr: "Hebbal, Bengaluru", lat: 13.0358, lng: 77.597 },
};

const hash = (s: string) => bcrypt.hashSync(s, 10);

function at(hoursFromNow: number): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + hoursFromNow);
  return d;
}

async function main() {
  console.log("🌱 Resetting app data…");
  // Order matters for FK constraints.
  await prisma.walletTransaction.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.message.deleteMany();
  await prisma.liveLocation.deleteMany();
  await prisma.trip.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.ride.deleteMany();
  await prisma.savedPlace.deleteMany();
  await prisma.vehicle.deleteMany();
  await prisma.wallet.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();

  const settings = {
    fuel_cost_per_litre: 105,
    cost_per_km: 8,
    currency: "INR",
    co2_per_litre: 2.31,
  };

  // ── Organization A: Acme ──────────────────────────────────────────
  const acme = await prisma.organization.create({
    data: { name: "Acme Corp", domain: "acme.com", settings },
  });
  // ── Organization B: Globex (proves multi-tenant isolation) ─────────
  const globex = await prisma.organization.create({
    data: { name: "Globex Inc", domain: "globex.com", settings },
  });

  async function makeUser(orgId: string, name: string, email: string, role: "COMPANY_ADMIN" | "EMPLOYEE", phone: string) {
    return prisma.user.create({
      data: {
        orgId,
        name,
        email,
        phone,
        role,
        passwordHash: hash("password"),
        wallet: { create: { balance: role === "EMPLOYEE" ? 500 : 0 } },
      },
    });
  }

  const acmeAdmin = await makeUser(acme.id, "Aditi Rao (Admin)", "admin@acme.com", "COMPANY_ADMIN", "+91 90000 00001");
  const alice = await makeUser(acme.id, "Alice Menon", "alice@acme.com", "EMPLOYEE", "+91 90000 00002");
  const bob = await makeUser(acme.id, "Bob Kumar", "bob@acme.com", "EMPLOYEE", "+91 90000 00003");
  const carol = await makeUser(acme.id, "Carol D'Souza", "carol@acme.com", "EMPLOYEE", "+91 90000 00004");
  const dave = await makeUser(acme.id, "Dave Nair", "dave@acme.com", "EMPLOYEE", "+91 90000 00005");

  const globexAdmin = await makeUser(globex.id, "Gita Shah (Admin)", "admin@globex.com", "COMPANY_ADMIN", "+91 90000 00010");
  const gina = await makeUser(globex.id, "Gina Roy", "gina@globex.com", "EMPLOYEE", "+91 90000 00011");
  const hari = await makeUser(globex.id, "Hari Verma", "hari@globex.com", "EMPLOYEE", "+91 90000 00012");

  // Saved places for Alice & Bob (autofill the ride forms in the demo).
  await prisma.savedPlace.createMany({
    data: [
      { userId: alice.id, label: "Home", address: P.whitefield.addr, lat: P.whitefield.lat, lng: P.whitefield.lng },
      { userId: alice.id, label: "Office", address: P.mgRoad.addr, lat: P.mgRoad.lat, lng: P.mgRoad.lng },
      { userId: bob.id, label: "Home", address: P.electronicCity.addr, lat: P.electronicCity.lat, lng: P.electronicCity.lng },
      { userId: bob.id, label: "Office", address: P.koramangala.addr, lat: P.koramangala.lat, lng: P.koramangala.lng },
    ],
  });

  // Vehicles
  const aliceCar = await prisma.vehicle.create({
    data: { orgId: acme.id, ownerUserId: alice.id, model: "Maruti Swift", registrationNumber: "KA01AB1234", type: "CAR", seatingCapacity: 4, fuelType: "PETROL", mileageKmpl: 18 },
  });
  const bobCar = await prisma.vehicle.create({
    data: { orgId: acme.id, ownerUserId: bob.id, model: "Hyundai Creta", registrationNumber: "KA05CD5678", type: "CAR", seatingCapacity: 5, fuelType: "DIESEL", mileageKmpl: 17 },
  });
  const daveCar = await prisma.vehicle.create({
    data: { orgId: acme.id, ownerUserId: dave.id, model: "Tata Nexon EV", registrationNumber: "KA03EV9012", type: "CAR", seatingCapacity: 5, fuelType: "EV", mileageKmpl: 25 },
  });
  const carolBike = await prisma.vehicle.create({
    data: { orgId: acme.id, ownerUserId: carol.id, model: "TVS Jupiter", registrationNumber: "KA04BK2233", type: "BIKE", seatingCapacity: 1, fuelType: "PETROL", mileageKmpl: 50 },
  });
  await prisma.vehicle.create({
    data: { orgId: globex.id, ownerUserId: gina.id, model: "Honda City", registrationNumber: "KA02GX3456", type: "CAR", seatingCapacity: 5, fuelType: "PETROL", mileageKmpl: 16 },
  });

  async function makeRide(orgId: string, driverId: string, vehicleId: string, from: typeof P.whitefield, to: typeof P.mgRoad, departure: Date, seats: number, fare: number) {
    const route = await maps.getRoute({ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng });
    return prisma.ride.create({
      data: {
        orgId,
        driverUserId: driverId,
        vehicleId,
        originAddr: from.addr, originLat: from.lat, originLng: from.lng,
        destAddr: to.addr, destLat: to.lat, destLng: to.lng,
        routePolyline: route.polyline,
        routeDistanceM: route.distanceM,
        routeDurationS: route.durationS,
        departureTime: departure,
        totalSeats: seats,
        availableSeats: seats,
        farePerSeat: fare,
        status: "OPEN",
      },
    });
  }

  console.log("🛣️  Building routes (OSRM)…");
  // Open rides in Acme along the Whitefield → central corridor (varied ride modes).
  await makeRide(acme.id, alice.id, aliceCar.id, P.whitefield, P.mgRoad, at(2), 3, 90);        // CAR
  await makeRide(acme.id, carol.id, carolBike.id, P.whitefield, P.mgRoad, at(2), 1, 40);        // BIKE (same corridor → mode filter demo)
  await makeRide(acme.id, bob.id, bobCar.id, P.electronicCity, P.koramangala, at(3), 4, 70);     // CAR
  await makeRide(acme.id, dave.id, daveCar.id, P.hebbal, P.indiranagar, at(4), 4, 60);          // CAR
  // A ride in Globex (must never appear in Acme searches).
  const ginaVehicle = await prisma.vehicle.findFirstOrThrow({ where: { orgId: globex.id } });
  await makeRide(globex.id, gina.id, ginaVehicle.id, P.marathahalli, P.mgRoad, at(2), 3, 85);

  // ── One COMPLETED + PAID trip so History & Reports are non-empty ──
  console.log("✅ Seeding a completed + paid trip…");
  const doneRoute = await maps.getRoute({ lat: P.whitefield.lat, lng: P.whitefield.lng }, { lat: P.mgRoad.lat, lng: P.mgRoad.lng });
  const doneRide = await prisma.ride.create({
    data: {
      orgId: acme.id,
      driverUserId: dave.id,
      vehicleId: daveCar.id,
      originAddr: P.whitefield.addr, originLat: P.whitefield.lat, originLng: P.whitefield.lng,
      destAddr: P.mgRoad.addr, destLat: P.mgRoad.lat, destLng: P.mgRoad.lng,
      routePolyline: doneRoute.polyline,
      routeDistanceM: doneRoute.distanceM,
      routeDurationS: doneRoute.durationS,
      departureTime: at(-24),
      totalSeats: 3,
      availableSeats: 1,
      farePerSeat: 90,
      status: "COMPLETED",
    },
  });
  const carolBooking = await prisma.booking.create({
    data: {
      rideId: doneRide.id,
      passengerUserId: carol.id,
      seatsBooked: 2,
      pickupAddr: P.marathahalli.addr, pickupLat: P.marathahalli.lat, pickupLng: P.marathahalli.lng,
      dropAddr: P.mgRoad.addr, dropLat: P.mgRoad.lat, dropLng: P.mgRoad.lng,
      fareAmount: 180,
      status: "COMPLETED",
    },
  });
  const doneTrip = await prisma.trip.create({
    data: {
      rideId: doneRide.id,
      status: "PAYMENT_COMPLETED",
      startedAt: at(-24),
      completedAt: at(-23),
      distanceKm: +(doneRoute.distanceM / 1000).toFixed(2),
      durationMin: +(doneRoute.durationS / 60).toFixed(0),
    },
  });
  await prisma.payment.create({
    data: { bookingId: carolBooking.id, method: "WALLET", status: "PAID", amount: 180 },
  });
  // Ledger: Carol paid, Dave earned.
  const carolWallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: carol.id } });
  const daveWallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: dave.id } });
  await prisma.walletTransaction.create({ data: { walletId: carolWallet.id, type: "DEBIT", amount: 180, ref: "Ride fare (seed)" } });
  await prisma.walletTransaction.create({ data: { walletId: daveWallet.id, type: "CREDIT", amount: 180, ref: "Ride earning (seed)" } });
  await prisma.wallet.update({ where: { id: carolWallet.id }, data: { balance: 320 } });
  await prisma.wallet.update({ where: { id: daveWallet.id }, data: { balance: 680 } });
  await prisma.message.create({ data: { tripId: doneTrip.id, senderId: dave.id, body: "On my way, reaching Marathahalli in 5 min." } });

  console.log("\n✨ Seed complete.");
  console.log("   Org A → acme.com   | admin@acme.com / alice@acme.com / bob@acme.com … (password: 'password')");
  console.log("   Org B → globex.com | admin@globex.com / gina@globex.com (password: 'password')");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
