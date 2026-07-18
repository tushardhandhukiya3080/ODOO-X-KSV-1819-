import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, conflict, notFound } from "../../lib/http.js";
import { orgId, requireAuth, requireRole } from "../../middleware/auth.js";

export const adminRouter = Router();
// Every admin route requires COMPANY_ADMIN — employees are blocked here.
adminRouter.use(requireAuth, requireRole("COMPANY_ADMIN"));

// Employees in my org.
adminRouter.get(
  "/employees",
  ah(async (req, res) => {
    const users = await prisma.user.findMany({
      where: { orgId: orgId(req) },
      select: {
        id: true, name: true, email: true, phone: true, role: true, createdAt: true,
        _count: { select: { offeredRides: true, bookings: true, vehicles: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    res.json(users);
  })
);

const createEmployeeSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6),
  phone: z.string().optional(),
  role: z.enum(["EMPLOYEE", "COMPANY_ADMIN"]).default("EMPLOYEE"),
});

adminRouter.post(
  "/employees",
  ah(async (req, res) => {
    const b = createEmployeeSchema.parse(req.body);
    const dupe = await prisma.user.findUnique({
      where: { orgId_email: { orgId: orgId(req), email: b.email.toLowerCase() } },
    });
    if (dupe) throw conflict("Email already registered in this organization");
    const user = await prisma.user.create({
      data: {
        orgId: orgId(req),
        name: b.name,
        email: b.email.toLowerCase(),
        phone: b.phone,
        passwordHash: await bcrypt.hash(b.password, 10),
        role: b.role,
        wallet: { create: { balance: 0 } },
      },
      select: { id: true, name: true, email: true, role: true },
    });
    res.status(201).json(user);
  })
);

// All vehicles across the org.
adminRouter.get(
  "/vehicles",
  ah(async (req, res) => {
    const vehicles = await prisma.vehicle.findMany({
      where: { orgId: orgId(req) },
      include: { owner: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(vehicles);
  })
);

// Read / update org cost configuration.
adminRouter.get(
  "/settings",
  ah(async (req, res) => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId(req) } });
    res.json({ id: org.id, name: org.name, domain: org.domain, settings: org.settings });
  })
);

const settingsSchema = z.object({
  fuel_cost_per_litre: z.number().positive(),
  cost_per_km: z.number().positive(),
  currency: z.string().min(1),
  co2_per_litre: z.number().positive().default(2.31),
});

adminRouter.put(
  "/settings",
  ah(async (req, res) => {
    const b = settingsSchema.parse(req.body);
    const org = await prisma.organization.update({
      where: { id: orgId(req) },
      data: { settings: b },
    });
    res.json({ settings: org.settings });
  })
);

adminRouter.delete(
  "/employees/:id",
  ah(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user || user.orgId !== orgId(req)) throw notFound("Employee not found");
    await prisma.user.delete({ where: { id: req.params.id } });
    res.status(204).end();
  })
);
