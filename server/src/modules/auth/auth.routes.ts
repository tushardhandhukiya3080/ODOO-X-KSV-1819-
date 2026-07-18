import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, badRequest, conflict, unauthorized } from "../../lib/http.js";
import { signAccess, signRefresh, verifyRefresh } from "../../lib/jwt.js";
import { requireAuth } from "../../middleware/auth.js";

export const authRouter = Router();

const registerOrgSchema = z.object({
  orgName: z.string().min(2),
  domain: z.string().min(2), // e.g. acme.com
  adminName: z.string().min(2),
  adminEmail: z.string().email(),
  password: z.string().min(6),
  fuelCostPerLitre: z.number().positive().default(105),
  costPerKm: z.number().positive().default(8),
  currency: z.string().default("INR"),
});

// Register a brand-new organization + its first COMPANY_ADMIN.
authRouter.post(
  "/register-org",
  ah(async (req, res) => {
    const b = registerOrgSchema.parse(req.body);
    const existing = await prisma.organization.findUnique({ where: { domain: b.domain } });
    if (existing) throw conflict("Organization domain already registered");

    const org = await prisma.organization.create({
      data: {
        name: b.orgName,
        domain: b.domain.toLowerCase(),
        settings: {
          fuel_cost_per_litre: b.fuelCostPerLitre,
          cost_per_km: b.costPerKm,
          currency: b.currency,
          co2_per_litre: 2.31, // kg CO2 per litre petrol
        },
        users: {
          create: {
            name: b.adminName,
            email: b.adminEmail.toLowerCase(),
            passwordHash: await bcrypt.hash(b.password, 10),
            role: "COMPANY_ADMIN",
            wallet: { create: { balance: 0 } },
          },
        },
      },
      include: { users: true },
    });

    const admin = org.users[0];
    const claims = { sub: admin.id, orgId: org.id, role: admin.role };
    res.status(201).json({
      org: { id: org.id, name: org.name, domain: org.domain },
      user: publicUser(admin),
      accessToken: signAccess(claims),
      refreshToken: signRefresh(claims),
    });
  })
);

const signupSchema = z.object({
  domain: z.string().min(2), // join an existing org by domain
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6),
  phone: z.string().optional(),
});

// Employee self-signup into an existing organization (by domain).
authRouter.post(
  "/signup",
  ah(async (req, res) => {
    const b = signupSchema.parse(req.body);
    const org = await prisma.organization.findUnique({ where: { domain: b.domain.toLowerCase() } });
    if (!org) throw badRequest("No organization registered for that domain");

    const dupe = await prisma.user.findUnique({
      where: { orgId_email: { orgId: org.id, email: b.email.toLowerCase() } },
    });
    if (dupe) throw conflict("Email already registered in this organization");

    const user = await prisma.user.create({
      data: {
        orgId: org.id,
        name: b.name,
        email: b.email.toLowerCase(),
        phone: b.phone,
        passwordHash: await bcrypt.hash(b.password, 10),
        role: "EMPLOYEE",
        wallet: { create: { balance: 0 } },
      },
    });

    const claims = { sub: user.id, orgId: org.id, role: user.role };
    res.status(201).json({
      user: publicUser(user),
      accessToken: signAccess(claims),
      refreshToken: signRefresh(claims),
    });
  })
);

const loginSchema = z.object({
  domain: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(1),
});

// Login is org-scoped: same email can exist in two orgs — the domain disambiguates.
authRouter.post(
  "/login",
  ah(async (req, res) => {
    const b = loginSchema.parse(req.body);
    const org = await prisma.organization.findUnique({ where: { domain: b.domain.toLowerCase() } });
    if (!org) throw unauthorized("Invalid organization, email or password");

    const user = await prisma.user.findUnique({
      where: { orgId_email: { orgId: org.id, email: b.email.toLowerCase() } },
    });
    if (!user) throw unauthorized("Invalid organization, email or password");

    const ok = await bcrypt.compare(b.password, user.passwordHash);
    if (!ok) throw unauthorized("Invalid organization, email or password");

    const claims = { sub: user.id, orgId: org.id, role: user.role };
    res.json({
      org: { id: org.id, name: org.name, domain: org.domain },
      user: publicUser(user),
      accessToken: signAccess(claims),
      refreshToken: signRefresh(claims),
    });
  })
);

authRouter.post(
  "/refresh",
  ah(async (req, res) => {
    const token = z.object({ refreshToken: z.string() }).parse(req.body).refreshToken;
    try {
      const claims = verifyRefresh(token);
      const fresh = { sub: claims.sub, orgId: claims.orgId, role: claims.role };
      res.json({ accessToken: signAccess(fresh), refreshToken: signRefresh(fresh) });
    } catch {
      throw unauthorized("Invalid refresh token");
    }
  })
);

authRouter.get(
  "/me",
  requireAuth,
  ah(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.auth!.sub },
      include: { organization: true, wallet: true },
    });
    if (!user) throw unauthorized();
    res.json({
      user: publicUser(user),
      org: { id: user.organization.id, name: user.organization.name, domain: user.organization.domain, settings: user.organization.settings },
      wallet: user.wallet ? { balance: user.wallet.balance } : { balance: 0 },
    });
  })
);

function publicUser(u: {
  id: string;
  orgId: string;
  name: string;
  email: string;
  phone?: string | null;
  role: string;
  profilePhoto?: string | null;
}) {
  return {
    id: u.id,
    orgId: u.orgId,
    name: u.name,
    email: u.email,
    phone: u.phone ?? null,
    role: u.role,
    profilePhoto: u.profilePhoto ?? null,
  };
}
