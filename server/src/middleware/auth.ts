import type { NextFunction, Request, Response } from "express";
import { verifyAccess, type JwtClaims } from "../lib/jwt.js";
import { forbidden, unauthorized } from "../lib/http.js";

// Augment Express Request with authenticated principal.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: JwtClaims;
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next(unauthorized("Missing bearer token"));
  const token = header.slice("Bearer ".length);
  try {
    req.auth = verifyAccess(token);
    return next();
  } catch {
    return next(unauthorized("Invalid or expired token"));
  }
}

export function requireRole(...roles: JwtClaims["role"][]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(unauthorized());
    if (!roles.includes(req.auth.role)) {
      return next(forbidden(`Requires role: ${roles.join(" or ")}`));
    }
    return next();
  };
}

// Convenience accessor — every query MUST scope by this org id.
export function orgId(req: Request): string {
  if (!req.auth) throw unauthorized();
  return req.auth.orgId;
}

export function userId(req: Request): string {
  if (!req.auth) throw unauthorized();
  return req.auth.sub;
}
