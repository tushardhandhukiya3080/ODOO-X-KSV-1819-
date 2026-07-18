import dotenv from "dotenv";
dotenv.config();

function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing env var: ${name}`);
  return v;
}

export const env = {
  port: Number(req("PORT", "4000")),
  clientOrigin: req("CLIENT_ORIGIN", "http://localhost:5173"),
  databaseUrl: req("DATABASE_URL"),
  jwt: {
    accessSecret: req("JWT_ACCESS_SECRET", "dev_access_secret"),
    refreshSecret: req("JWT_REFRESH_SECRET", "dev_refresh_secret"),
    accessTtl: req("ACCESS_TOKEN_TTL", "15m"),
    refreshTtl: req("REFRESH_TOKEN_TTL", "7d"),
  },
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID ?? "",
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? "",
    get enabled() {
      return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
    },
  },
  maps: {
    osrmBaseUrl: req("OSRM_BASE_URL", "https://router.project-osrm.org"),
    nominatimBaseUrl: req("NOMINATIM_BASE_URL", "https://nominatim.openstreetmap.org"),
  },
};
