import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, forbidden, notFound } from "../../lib/http.js";
import { orgId, requireAuth, userId } from "../../middleware/auth.js";

export const vehiclesRouter = Router();
vehiclesRouter.use(requireAuth);

// List the current user's vehicles (org-scoped).
vehiclesRouter.get(
  "/",
  ah(async (req, res) => {
    const vehicles = await prisma.vehicle.findMany({
      where: { orgId: orgId(req), ownerUserId: userId(req) },
      orderBy: { createdAt: "desc" },
    });
    res.json(vehicles);
  })
);

const vehicleSchema = z.object({
  model: z.string().min(1),
  registrationNumber: z.string().min(3),
  type: z.enum(["BIKE", "CAR", "AUTO", "TAXI"]).default("CAR"),
  seatingCapacity: z.number().int().min(1).max(8),
  fuelType: z.enum(["PETROL", "DIESEL", "CNG", "EV", "HYBRID"]).default("PETROL"),
  mileageKmpl: z.number().positive().default(15),
});

vehiclesRouter.post(
  "/",
  ah(async (req, res) => {
    const b = vehicleSchema.parse(req.body);
    const vehicle = await prisma.vehicle.create({
      data: {
        orgId: orgId(req),
        ownerUserId: userId(req),
        model: b.model,
        registrationNumber: b.registrationNumber.toUpperCase(),
        type: b.type,
        seatingCapacity: b.seatingCapacity,
        fuelType: b.fuelType,
        mileageKmpl: b.mileageKmpl,
      },
    });
    res.status(201).json(vehicle);
  })
);

vehiclesRouter.patch(
  "/:id",
  ah(async (req, res) => {
    const existing = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.orgId !== orgId(req)) throw notFound("Vehicle not found");
    if (existing.ownerUserId !== userId(req)) throw forbidden("Not your vehicle");
    const b = vehicleSchema.partial().parse(req.body);
    const vehicle = await prisma.vehicle.update({
      where: { id: req.params.id },
      data: {
        ...b,
        registrationNumber: b.registrationNumber?.toUpperCase(),
      },
    });
    res.json(vehicle);
  })
);

vehiclesRouter.delete(
  "/:id",
  ah(async (req, res) => {
    const existing = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.orgId !== orgId(req)) throw notFound("Vehicle not found");
    if (existing.ownerUserId !== userId(req)) throw forbidden("Not your vehicle");
    await prisma.vehicle.update({ where: { id: req.params.id }, data: { active: false } });
    res.status(204).end();
  })
);
