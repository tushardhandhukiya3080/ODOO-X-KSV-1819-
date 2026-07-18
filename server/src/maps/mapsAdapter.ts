import { env } from "../config/env.js";
import { decodePolyline, haversine, type LatLng } from "./geo.js";

export interface RouteResult {
  polyline: string; // encoded (precision 5)
  coordinates: LatLng[];
  distanceM: number;
  durationS: number;
}

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
}

export interface MapsAdapter {
  getRoute(from: LatLng, to: LatLng): Promise<RouteResult>;
  getETA(from: LatLng, to: LatLng): Promise<{ distanceM: number; durationS: number }>;
  geocode(query: string): Promise<GeocodeResult[]>;
}

// ── OSRM + Nominatim implementation (free, no API key) ──────────────────

class OsrmAdapter implements MapsAdapter {
  async getRoute(from: LatLng, to: LatLng): Promise<RouteResult> {
    const url =
      `${env.maps.osrmBaseUrl}/route/v1/driving/` +
      `${from.lng},${from.lat};${to.lng},${to.lat}` +
      `?overview=full&geometries=polyline`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`OSRM ${res.status}`);
      const data = (await res.json()) as any;
      const route = data?.routes?.[0];
      if (!route) throw new Error("No route");
      return {
        polyline: route.geometry as string,
        coordinates: decodePolyline(route.geometry as string),
        distanceM: route.distance as number,
        durationS: route.duration as number,
      };
    } catch {
      // Fallback: straight line so the app never blocks on an external outage.
      return this.straightLine(from, to);
    }
  }

  async getETA(from: LatLng, to: LatLng) {
    const r = await this.getRoute(from, to);
    return { distanceM: r.distanceM, durationS: r.durationS };
  }

  async geocode(query: string): Promise<GeocodeResult[]> {
    const url =
      `${env.maps.nominatimBaseUrl}/search?format=jsonv2&limit=6&q=` +
      encodeURIComponent(query);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "carpool-hackathon/1.0" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`Nominatim ${res.status}`);
      const data = (await res.json()) as any[];
      return data.map((d) => ({
        address: d.display_name as string,
        lat: Number(d.lat),
        lng: Number(d.lon),
      }));
    } catch {
      return [];
    }
  }

  private straightLine(from: LatLng, to: LatLng): RouteResult {
    const distanceM = haversine(from, to);
    // Assume ~30 km/h average urban speed for a rough ETA.
    const durationS = (distanceM / 1000 / 30) * 3600;
    return {
      polyline: encodePolyline([from, to]),
      coordinates: [from, to],
      distanceM,
      durationS,
    };
  }
}

// Minimal polyline encoder (precision 5) for the straight-line fallback.
function encodePolyline(path: LatLng[], precision = 5): string {
  const factor = Math.pow(10, precision);
  let lastLat = 0;
  let lastLng = 0;
  let out = "";
  const encode = (v: number) => {
    let value = v < 0 ? ~(v << 1) : v << 1;
    let s = "";
    while (value >= 0x20) {
      s += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
      value >>= 5;
    }
    s += String.fromCharCode(value + 63);
    return s;
  };
  for (const p of path) {
    const lat = Math.round(p.lat * factor);
    const lng = Math.round(p.lng * factor);
    out += encode(lat - lastLat);
    out += encode(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out;
}

export const maps: MapsAdapter = new OsrmAdapter();
