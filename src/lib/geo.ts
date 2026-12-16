// Geodesy helpers mirroring `crates/cyber-runner-core/src/geo.rs`.
// Used for instant client-side projection between WGS-84 (iOS / OSM),
// GCJ-02 (Amap / Tencent / Apple Maps in China), and BD-09 (Baidu Maps).

import type { Datum, LatLng } from "./api";

const PI = Math.PI;
const X_PI = (PI * 3000) / 180;
const KRASOVSKY_A = 6_378_245.0;
const KRASOVSKY_EE = 0.006_693_421_622_965_943;

export const DATUM_LABELS: Record<Datum, string> = {
  gcj02: "高德/腾讯",
  bd09: "百度",
  wgs84: "GPS",
};

export const DATUM_SHORT: Record<Datum, string> = {
  gcj02: "GCJ-02",
  bd09: "BD-09",
  wgs84: "WGS-84",
};

export function isValidLatLng(p: LatLng): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    p.lng >= -180 &&
    p.lng <= 180
  );
}

export function outOfChina(p: LatLng): boolean {
  return p.lng < 73.66 || p.lng > 135.05 || p.lat < 3.86 || p.lat > 53.55;
}

function gcjDelta(p: LatLng): [number, number] {
  const x = p.lng - 105.0;
  const y = p.lat - 35.0;
  let dLat = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  dLat += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  dLat += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  dLat += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;

  let dLng = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  dLng += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  dLng += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  dLng += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;

  const radLat = (p.lat / 180.0) * PI;
  const sinLat = Math.sin(radLat);
  const magic = 1.0 - KRASOVSKY_EE * sinLat * sinLat;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((KRASOVSKY_A * (1.0 - KRASOVSKY_EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((KRASOVSKY_A / sqrtMagic) * Math.cos(radLat) * PI);
  return [dLat, dLng];
}

export function wgs84ToGcj02(p: LatLng): LatLng {
  if (outOfChina(p)) return { ...p };
  const [dLat, dLng] = gcjDelta(p);
  return { lat: p.lat + dLat, lng: p.lng + dLng };
}

export function gcj02ToWgs84(g: LatLng): LatLng {
  if (outOfChina(g)) return { ...g };
  let wLat = g.lat;
  let wLng = g.lng;
  for (let i = 0; i < 8; i++) {
    const f = wgs84ToGcj02({ lat: wLat, lng: wLng });
    const eLat = f.lat - g.lat;
    const eLng = f.lng - g.lng;
    wLat -= eLat;
    wLng -= eLng;
    if (Math.abs(eLat) < 1e-10 && Math.abs(eLng) < 1e-10) break;
  }
  return { lat: wLat, lng: wLng };
}

export function bd09ToGcj02(p: LatLng): LatLng {
  const x = p.lng - 0.0065;
  const y = p.lat - 0.006;
  const z = Math.hypot(x, y) - 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
  return { lat: z * Math.sin(theta), lng: z * Math.cos(theta) };
}

export function gcj02ToBd09(p: LatLng): LatLng {
  const x = p.lng;
  const y = p.lat;
  const z = Math.hypot(x, y) + 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) + 0.000003 * Math.cos(x * X_PI);
  return { lat: z * Math.sin(theta) + 0.006, lng: z * Math.cos(theta) + 0.0065 };
}

export function toWgs84(p: LatLng, datum: Datum): LatLng {
  if (datum === "wgs84") return { ...p };
  if (datum === "gcj02") return gcj02ToWgs84(p);
  return gcj02ToWgs84(bd09ToGcj02(p));
}

export function fromWgs84(p: LatLng, datum: Datum): LatLng {
  if (datum === "wgs84") return { ...p };
  if (datum === "gcj02") return wgs84ToGcj02(p);
  return gcj02ToBd09(wgs84ToGcj02(p));
}

/**
 * Parse a single coordinate string such as:
 * - `116.3576, 39.9608` (lng,lat — Baidu / Amap picker default)
 * - `39.9608, 116.3576` (lat,lng — Apple / Google Maps)
 * - `{"lng": 116.3576, "lat": 39.9608}`
 */
export function parseCoordText(input: string): LatLng | null {
  const cleaned = input.trim().replaceAll("，", ",").replace(/[()（）]/g, " ");
  if (!cleaned) return null;

  if (cleaned.startsWith("{") || cleaned.startsWith("[")) {
    try {
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed) && parsed.length >= 2) {
        const a = Number(parsed[0]);
        const b = Number(parsed[1]);
        const p = Math.abs(a) <= 90 && Math.abs(b) > 90 ? { lat: a, lng: b } : { lat: b, lng: a };
        return isValidLatLng(p) ? p : null;
      }
      if (parsed && typeof parsed === "object") {
        const lat = Number(parsed.lat ?? parsed.latitude);
        const lng = Number(parsed.lng ?? parsed.lon ?? parsed.longitude);
        const p = { lat, lng };
        return isValidLatLng(p) ? p : null;
      }
    } catch {
      return null;
    }
  }

  const parts = cleaned
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return null;
  const [a, b] = parts;
  // Default `lng,lat` unless `b` can't be a latitude (|b| > 90) while `a` can.
  const latFirst = Math.abs(a) <= 90 && Math.abs(b) > 90;
  const p = latFirst ? { lat: a, lng: b } : { lat: b, lng: a };
  return isValidLatLng(p) ? p : null;
}

export function formatCoord(p: LatLng, decimals = 6): string {
  return `${p.lng.toFixed(decimals)}, ${p.lat.toFixed(decimals)}`;
}
