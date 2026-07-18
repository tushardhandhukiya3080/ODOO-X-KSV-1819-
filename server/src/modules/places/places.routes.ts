import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ah, notFound } from "../../lib/http.js";
import { requireAuth, userId } from "../../middleware/auth.js";
import { maps } from "../../maps/mapsAdapter.js";

export const placesRouter = Router();
placesRouter.use(requireAuth);

placesRouter.get(
  "/",
  ah(async (req, res) => {
    const places = await prisma.savedPlace.findMany({
      where: { userId: userId(req) },
      orderBy: { label: "asc" },
    });
    res.json(places);
  })
);

const placeSchema = z.object({
  label: z.string().min(1),
  address: z.string().min(1),
  lat: z.number(),
  lng: z.number(),
});

placesRouter.post(
  "/",
  ah(async (req, res) => {
    const b = placeSchema.parse(req.body);
    const place = await prisma.savedPlace.create({ data: { ...b, userId: userId(req) } });
    res.status(201).json(place);
  })
);

placesRouter.delete(
  "/:id",
  ah(async (req, res) => {
    const p = await prisma.savedPlace.findUnique({ where: { id: req.params.id } });
    if (!p || p.userId !== userId(req)) throw notFound("Place not found");
    await prisma.savedPlace.delete({ where: { id: req.params.id } });
    res.status(204).end();
  })
);

// Geocoding proxy (keeps Nominatim's User-Agent + rate discipline server-side).
placesRouter.get(
  "/geocode",
  ah(async (req, res) => {
    const q = z.object({ q: z.string().min(2) }).parse(req.query);
    res.json(await maps.geocode(q.q));
  })
);
