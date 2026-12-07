import * as THREE from 'three';

export const EARTH_KM = 6371;
const D2R = Math.PI / 180;

/** Lat/lon (deg) to scene coords on a sphere of radius r (Earth radius = 1). Matches THREE.SphereGeometry UVs. */
export function latLonToVec3(lat: number, lon: number, r = 1, out = new THREE.Vector3()) {
  const la = lat * D2R;
  const lo = lon * D2R;
  return out.set(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo));
}

export function vec3ToLatLon(v: THREE.Vector3) {
  const r = v.length();
  return { lat: Math.asin(v.y / r) / D2R, lon: Math.atan2(-v.z, v.x) / D2R };
}

/** ECI km -> scene units (y-up). */
export function eciToScene(p: { x: number; y: number; z: number }, out = new THREE.Vector3()) {
  return out.set(p.x / EARTH_KM, p.z / EARTH_KM, -p.y / EARTH_KM);
}

/** Great-circle points between two lat/lon pairs, lifted by an arc height. */
export function greatCircle(a: [number, number], b: [number, number], n = 64, r = 1, lift = 0) {
  const va = latLonToVec3(a[0], a[1], 1);
  const vb = latLonToVec3(b[0], b[1], 1);
  const pts: THREE.Vector3[] = [];
  const omega = va.angleTo(vb);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const s = Math.sin(omega) || 1;
    const p = va
      .clone()
      .multiplyScalar(Math.sin((1 - t) * omega) / s)
      .add(vb.clone().multiplyScalar(Math.sin(t * omega) / s));
    p.normalize().multiplyScalar(r + lift * Math.sin(Math.PI * t));
    pts.push(p);
  }
  return pts;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dLat = (lat2 - lat1) * D2R;
  const dLon = (lon2 - lon1) * D2R;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(x));
}

/** StratoSignal footprint: Earth central angle (rad) for min elevation angle at altitude. */
export function footprintAngle(altKm: number, minElevDeg = 8.2) {
  const e = minElevDeg * D2R;
  const ratio = EARTH_KM / (EARTH_KM + altKm);
  return Math.acos(ratio * Math.cos(e)) - e;
}
