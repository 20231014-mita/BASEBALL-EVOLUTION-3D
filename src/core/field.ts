// Field geometry (meters). Home plate at origin, y up, field extends toward -z.
// +x is the first-base side. Spray angle phi: 0 = center field, + = right field.

export interface Vec3 { x: number; y: number; z: number }
export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

export const BASE_DIST = 27.431;
const H = BASE_DIST / Math.SQRT2;
export const HOME: Vec3 = v3(0, 0, 0);
export const FIRST: Vec3 = v3(H, 0, -H);
export const SECOND: Vec3 = v3(0, 0, -2 * H);
export const THIRD: Vec3 = v3(-H, 0, -H);
export const BASES: Vec3[] = [HOME, FIRST, SECOND, THIRD];
export const MOUND: Vec3 = v3(0, 0.25, -18.44);
export const RUBBER_Z = -18.44;

export interface StadiumSpec {
  id: number;
  name: string;
  lf: number; // fence distance at left field line
  lcf: number;
  cf: number;
  rcf: number;
  rf: number;
  fenceHeight: number;
  capacity: number;
  dome?: boolean;
}

export const STADIUMS: StadiumSpec[] = [
  { id: 0, name: 'エボリューション・パーク', lf: 100, lcf: 116, cf: 122, rcf: 116, rf: 100, fenceHeight: 3.6, capacity: 38000 },
  { id: 1, name: 'ハーバーサイド・フィールド', lf: 96, lcf: 112, cf: 120, rcf: 110, rf: 98, fenceHeight: 4.2, capacity: 32000 },
  { id: 2, name: 'ノースリッジ・スタジアム', lf: 101, lcf: 120, cf: 125, rcf: 120, rf: 101, fenceHeight: 2.8, capacity: 42000 },
];

/** Fence distance for spray angle phi (radians, -pi/4..pi/4). */
export function fenceDistance(st: StadiumSpec, phi: number): number {
  const t = (phi + Math.PI / 4) / (Math.PI / 2); // 0 = LF line, 1 = RF line
  const pts = [st.lf, st.lcf, st.cf, st.rcf, st.rf];
  const f = Math.min(Math.max(t, 0), 1) * 4;
  const i = Math.min(Math.floor(f), 3);
  const u = f - i;
  // smooth (cosine) interpolation for a natural curved wall
  const s = (1 - Math.cos(u * Math.PI)) / 2;
  return pts[i] * (1 - s) + pts[i + 1] * s;
}

export function sprayAngle(p: { x: number; z: number }): number {
  return Math.atan2(p.x, -p.z);
}
export function horizDist(p: { x: number; z: number }): number {
  return Math.hypot(p.x, p.z);
}
export function isFairPoint(p: { x: number; z: number }): boolean {
  const phi = sprayAngle(p);
  return Math.abs(phi) <= Math.PI / 4 + 1e-6;
}
export function dist2(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Default defensive positions (fielder standing spots). */
export const DEFAULT_SPOTS: Record<string, Vec3> = {
  P: v3(0, 0, -17.8),
  C: v3(0, 0, 1.1),
  '1B': v3(17.5, 0, -24.5),
  '2B': v3(9.5, 0, -35),
  SS: v3(-9.5, 0, -35),
  '3B': v3(-18, 0, -23.5),
  LF: v3(-37, 0, -74),
  CF: v3(0, 0, -91),
  RF: v3(37, 0, -74),
};

export function basePos(i: number): Vec3 {
  return BASES[((i % 4) + 4) % 4];
}
