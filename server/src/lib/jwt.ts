import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export interface JwtClaims {
  sub: string; // user id
  orgId: string;
  role: "COMPANY_ADMIN" | "EMPLOYEE";
}

export function signAccess(claims: JwtClaims): string {
  return jwt.sign(claims, env.jwt.accessSecret, { expiresIn: env.jwt.accessTtl } as jwt.SignOptions);
}

export function signRefresh(claims: JwtClaims): string {
  return jwt.sign(claims, env.jwt.refreshSecret, { expiresIn: env.jwt.refreshTtl } as jwt.SignOptions);
}

export function verifyAccess(token: string): JwtClaims {
  return jwt.verify(token, env.jwt.accessSecret) as JwtClaims;
}

export function verifyRefresh(token: string): JwtClaims {
  return jwt.verify(token, env.jwt.refreshSecret) as JwtClaims;
}
