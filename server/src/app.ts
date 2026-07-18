import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import { errorHandler } from "./lib/http.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { vehiclesRouter } from "./modules/vehicles/vehicles.routes.js";
import { placesRouter } from "./modules/places/places.routes.js";
import { ridesRouter } from "./modules/rides/rides.routes.js";
import { bookingsRouter } from "./modules/bookings/bookings.routes.js";
import { tripsRouter } from "./modules/trips/trips.routes.js";
import { walletRouter } from "./modules/wallet/wallet.routes.js";
import { paymentsRouter } from "./modules/payments/payments.routes.js";
import { reportsRouter } from "./modules/reports/reports.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";

export function createApp() {
  const app = express();
  app.use(cors({ origin: env.clientOrigin, credentials: true }));
  app.use(express.json());

  app.get("/api/health", (_req, res) => res.json({ ok: true, ts: Date.now() }));

  app.use("/api/auth", authRouter);
  app.use("/api/vehicles", vehiclesRouter);
  app.use("/api/places", placesRouter);
  app.use("/api/rides", ridesRouter);
  app.use("/api/bookings", bookingsRouter);
  app.use("/api/trips", tripsRouter);
  app.use("/api/wallet", walletRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/reports", reportsRouter);
  app.use("/api/admin", adminRouter);

  app.use(errorHandler);
  return app;
}
