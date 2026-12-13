// Ball physics: gravity + quadratic drag + Magnus lift approximation.
import { CALM, type Env } from './weather';
import { type StadiumSpec, fenceDistance, horizDist, sprayAngle, type Vec3 } from './field';
import type { Hand, PitchType } from './types';
import { Rng, clamp } from './rng';

export const G = 9.81;
export const DRAG_K = 0.0047; // 0.5*Cd*rho*A/m
export const MAGNUS_K = 0.00030; // lift factor (per rad/s per m/s)
export const BALL_R = 0.0366;

export interface Sample { t: number; x: number; y: number; z: number }

export interface FlightResult {
  samples: Sample[]; // sampled at SAMPLE_DT
  landing: { t: number; x: number; z: number } | null; // first contact with ground (on the fly)
  homeRun: boolean;
  hitFence: boolean;
  fenceT?: number;
  foul: boolean; // final ruling for un-fielded ball (fair/foul)
  outOfPlay: boolean; // left the playing area (stands)
  /** Fair ball that touched the ground and then bounced over the fence (エンタイトルツーベース). */
  groundRuleDouble?: boolean;
  apexY: number;
  endT: number;
}

export const SAMPLE_DT = 1 / 60;

function deriv(vg: Vec3, spin: Vec3, extra: Vec3, wind?: { x: number; z: number }) {
  // aerodynamic forces act on the velocity relative to the air
  const v = wind ? { x: vg.x - wind.x, y: vg.y, z: vg.z - wind.z } : vg;
  const sp = Math.hypot(v.x, v.y, v.z);
  // drag
  let ax = -DRAG_K * sp * v.x;
  let ay = -DRAG_K * sp * v.y - G;
  let az = -DRAG_K * sp * v.z;
  // magnus: w x v
  ax += MAGNUS_K * (spin.y * v.z - spin.z * v.y);
  ay += MAGNUS_K * (spin.z * v.x - spin.x * v.z);
  az += MAGNUS_K * (spin.x * v.y - spin.y * v.x);
  return { ax: ax + extra.x, ay: ay + extra.y, az: az + extra.z };
}

/**
 * Simulate a batted ball from contact until it comes to rest, is caught by fence/stands,
 * or maxT. Handles bounces and rolling.
 */
export function simulateBattedBall(
  start: Vec3,
  vel: Vec3,
  spin: Vec3,
  stadium: StadiumSpec,
  maxT = 14,
  env: Env = CALM,
): FlightResult {
  const wind = env.wind.x || env.wind.z ? env.wind : undefined;
  const dt = 1 / 240;
  const p = { ...start };
  const v = { ...vel };
  const s = { ...spin };
  const samples: Sample[] = [{ t: 0, ...p }];
  let t = 0;
  let nextSample = SAMPLE_DT;
  let landing: FlightResult['landing'] = null;
  let homeRun = false;
  let hitFence = false;
  let fenceT: number | undefined;
  let outOfPlay = false;
  let apexY = p.y;
  let onGround = false;
  let bounces = 0;
  const zero = { x: 0, y: 0, z: 0 };
  while (t < maxT) {
    if (!onGround) {
      const a = deriv(v, s, zero, wind);
      v.x += a.ax * dt; v.y += a.ay * dt; v.z += a.az * dt;
      p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
      // spin decays slowly
      s.x *= 0.9995; s.y *= 0.9995; s.z *= 0.9995;
      if (p.y > apexY) apexY = p.y;
      if (p.y <= BALL_R && v.y < 0) {
        p.y = BALL_R;
        if (!landing) landing = { t, x: p.x, z: p.z };
        bounces++;
        // bounce
        const grass = horizDist(p) > 38;
        const e = (grass ? 0.42 : 0.5) * (env.wet ? 0.85 : 1); // wet ground: deader bounces
        v.y = -v.y * e;
        const fr = grass ? 0.72 : 0.8;
        v.x *= fr; v.z *= fr;
        s.x = s.y = s.z = 0;
        if (Math.abs(v.y) < 1.2 || bounces > 6) { onGround = true; v.y = 0; }
      }
    } else {
      // rolling with friction
      const hs = Math.hypot(v.x, v.z);
      const grass = horizDist(p) > 38;
      const decel = (grass ? 5.2 : 3.6) * (env.wet ? 1.2 : 1);
      if (hs < 0.15) { v.x = v.z = 0; }
      else {
        const nhs = Math.max(0, hs - decel * dt);
        v.x *= nhs / hs; v.z *= nhs / hs;
      }
      p.x += v.x * dt; p.z += v.z * dt;
    }
    t += dt;
    // fence / stands check (fair territory)
    const d = horizDist(p);
    const phi = sprayAngle(p);
    if (Math.abs(phi) <= Math.PI / 4 + 0.02) {
      const fd = fenceDistance(stadium, clamp(phi, -Math.PI / 4, Math.PI / 4));
      if (d >= fd) {
        if (p.y > stadium.fenceHeight && !landing) {
          homeRun = true;
          fenceT = t;
          samples.push({ t, ...p });
          // continue the flight a little for visuals
          let tt = t;
          const pp = { ...p }; const vv = { ...v };
          while (pp.y > 0 && tt < t + 3) {
            const a = deriv(vv, s, zero, wind);
            vv.x += a.ax * dt; vv.y += a.ay * dt; vv.z += a.az * dt;
            pp.x += vv.x * dt; pp.y += vv.y * dt; pp.z += vv.z * dt;
            tt += dt;
            if (tt >= nextSample) { samples.push({ t: tt, ...pp }); nextSample += SAMPLE_DT; }
            // stands rise up from the fence
            if (pp.y < (horizDist(pp) - fd) * 0.45 + stadium.fenceHeight) break;
          }
          return { samples, landing: { t: tt, x: pp.x, z: pp.z }, homeRun, hitFence, fenceT, foul: false, outOfPlay: true, apexY, endT: tt };
        }
        if (landing && p.y > stadium.fenceHeight) {
          // bounced in fair territory, then cleared the fence: dead ball, two bases
          fenceT = t;
          samples.push({ t, ...p });
          return { samples, landing, homeRun: false, hitFence, fenceT, foul: false, outOfPlay: true, groundRuleDouble: true, apexY, endT: t };
        }
        if (!hitFence) { hitFence = true; fenceT = t; }
        // bounce off the wall: reflect radial component
        const nx = p.x / d; const nz = p.z / d;
        const vr = v.x * nx + v.z * nz;
        if (vr > 0) {
          v.x -= (1 + 0.35) * vr * nx; v.z -= (1 + 0.35) * vr * nz;
          v.x *= 0.7; v.z *= 0.7;
        }
        p.x = nx * (fd - 0.05); p.z = nz * (fd - 0.05);
      }
    } else {
      // foul territory: stands beyond a margin from the lines
      const foulDepth = Math.abs(Math.sin(Math.abs(phi) - Math.PI / 4)) * d;
      const behindHome = p.z > 0 && d > 18;
      if ((foulDepth > 17 || behindHome) && p.y < 6) {
        outOfPlay = true;
      }
      if (foulDepth > 17 && p.y < 15) outOfPlay = true;
      if (outOfPlay) {
        samples.push({ t, ...p });
        return { samples, landing, homeRun: false, hitFence, foul: true, outOfPlay, apexY, endT: t };
      }
    }
    if (t >= nextSample) { samples.push({ t, ...p }); nextSample += SAMPLE_DT; }
    if (onGround && v.x === 0 && v.z === 0) break;
  }
  const foul = judgeFoul(samples, landing);
  return { samples, landing, homeRun, hitFence, fenceT, foul, outOfPlay, apexY, endT: t };
}

/**
 * Fair/foul for an un-touched ball: if it lands beyond the bases (past ~27m) use landing point;
 * otherwise use where it settles / passes the bases.
 */
function judgeFoul(samples: Sample[], landing: FlightResult['landing']): boolean {
  if (landing && horizDist(landing) > 29) return Math.abs(sprayAngle(landing)) > Math.PI / 4;
  // infield: check position when it passes 1B/3B distance or where it stops
  for (const s of samples) {
    if (horizDist(s) > 29 && s.y < 1) return Math.abs(sprayAngle(s)) > Math.PI / 4;
  }
  const last = samples[samples.length - 1];
  return Math.abs(sprayAngle(last)) > Math.PI / 4;
}

export function positionAt(samples: Sample[], t: number): Sample {
  if (t <= samples[0].t) return samples[0];
  const last = samples[samples.length - 1];
  if (t >= last.t) return last;
  // binary search
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (samples[m].t <= t) lo = m; else hi = m;
  }
  const a = samples[lo];
  const b = samples[hi];
  const u = (t - a.t) / (b.t - a.t || 1);
  return { t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
}

// ---------------- Pitching ----------------

export interface PitchSpec {
  type: PitchType;
  speedFactor: number; // relative to max velocity
  armSide: number; // m/s^2 toward arm side
  rise: number; // m/s^2 upward (counteracts gravity) - negative = drops
}

export const PITCH_SPECS: Record<PitchType, PitchSpec> = {
  FF: { type: 'FF', speedFactor: 1.0, armSide: 2.0, rise: 6.5 },
  TS: { type: 'TS', speedFactor: 0.97, armSide: 6.0, rise: 3.5 },
  CT: { type: 'CT', speedFactor: 0.95, armSide: -4.0, rise: 4.5 },
  SL: { type: 'SL', speedFactor: 0.87, armSide: -9.0, rise: 0.5 },
  CU: { type: 'CU', speedFactor: 0.78, armSide: -5.5, rise: -9.0 },
  FK: { type: 'FK', speedFactor: 0.87, armSide: 0.5, rise: -7.5 },
  CH: { type: 'CH', speedFactor: 0.83, armSide: 5.0, rise: 1.5 },
  SI: { type: 'SI', speedFactor: 0.92, armSide: 7.5, rise: -2.5 },
  SP: { type: 'SP', speedFactor: 0.9, armSide: 1.0, rise: -5.0 },
  KN: { type: 'KN', speedFactor: 0.72, armSide: 0, rise: -2.0 },
};

export interface PitchParams {
  type: PitchType;
  level: number; // 0-7 movement level (0 for FF)
  velocityKmh: number; // pitcher's current max velocity
  throws: Hand;
  target: { x: number; y: number }; // intended crossing point at plate
  breakMul: number; // 0.6 - 1.4 from ratings
  nobi: boolean;
  seed: number;
}

export interface PitchTrajectory {
  samples: Sample[];
  crossT: number;
  cross: { x: number; y: number };
  speedKmh: number;
  release: Vec3;
  type: PitchType;
  breakX: number; // total horizontal break vs straight line (m) for display
  breakY: number;
}

function pitchAccel(spec: PitchSpec, level: number, breakMul: number, armSign: number, nobi: boolean, t: number, rng: Rng | null, kn: number[]) {
  const lvlMul = (spec.type === 'FF' ? 1 : 0.55 + level * 0.12) * 0.62;
  let ax = spec.armSide * armSign * lvlMul * breakMul;
  let ay = spec.rise * lvlMul * breakMul;
  if (spec.type === 'FF' && nobi) ay += 2.0;
  if (spec.type === 'KN' && rng) {
    ax += Math.sin(t * kn[0] + kn[1]) * 6 * lvlMul;
    ay += Math.sin(t * kn[2] + kn[3]) * 5 * lvlMul;
  }
  return { x: ax, y: ay, z: 0 };
}

export const RELEASE_Z = -16.9; // ~1.5m in front of the rubber

export function computePitch(pp: PitchParams): PitchTrajectory {
  const spec = PITCH_SPECS[pp.type];
  const armSign = pp.throws === 'R' ? -1 : 1;
  const release: Vec3 = { x: 0.45 * armSign, y: 1.78, z: RELEASE_Z };
  const speed = (pp.velocityKmh * spec.speedFactor) / 3.6;
  const rng = new Rng(pp.seed);
  const kn = [rng.range(6, 11), rng.range(0, 6), rng.range(5, 9), rng.range(0, 6)];
  const zero = { x: 0, y: 0, z: 0 };
  const run = (vel: Vec3, record: boolean) => {
    const dt = 1 / 480;
    const p = { ...release };
    const v = { ...vel };
    const samples: Sample[] = record ? [{ t: 0, ...p }] : [];
    let t = 0;
    let next = 1 / 120;
    let cross: { x: number; y: number } | null = null;
    let crossT = 0;
    while (t < 2.5) {
      const ex = pitchAccel(spec, pp.level, pp.breakMul, armSign, pp.nobi, t, rng, kn);
      const a = deriv(v, zero, ex);
      v.x += a.ax * dt; v.y += a.ay * dt; v.z += a.az * dt;
      const pz = p.z;
      p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
      t += dt;
      if (!cross && pz < 0 && p.z >= 0) {
        const u = (0 - pz) / (p.z - pz);
        cross = { x: p.x - v.x * dt * (1 - u), y: p.y - v.y * dt * (1 - u) };
        crossT = t - dt * (1 - u);
      }
      if (record && t >= next) { samples.push({ t, ...p }); next += 1 / 120; }
      if (p.z > 1.6 || p.y < 0.03) break;
    }
    return { cross: cross ?? { x: p.x, y: p.y }, crossT: cross ? crossT : t, samples };
  };
  // aim iteratively
  const dz = -release.z;
  let aimX = pp.target.x;
  let aimY = pp.target.y;
  let vel: Vec3 = { x: 0, y: 0, z: speed };
  for (let i = 0; i < 6; i++) {
    const tf = dz / speed;
    vel = { x: (aimX - release.x) / tf, y: (aimY - release.y) / tf, z: speed };
    const n = Math.hypot(vel.x, vel.y, vel.z);
    vel = { x: (vel.x / n) * speed, y: (vel.y / n) * speed, z: (vel.z / n) * speed };
    const r = run(vel, false);
    aimX += pp.target.x - r.cross.x;
    aimY += pp.target.y - r.cross.y;
  }
  // straight-line reference for break display
  const res = run(vel, true);
  const tf = res.crossT;
  const straightX = release.x + vel.x * tf;
  const straightY = release.y + vel.y * tf - 0.5 * G * tf * tf;
  return {
    samples: res.samples,
    crossT: res.crossT,
    cross: res.cross,
    speedKmh: Math.round(speed * 3.6),
    release,
    type: pp.type,
    breakX: res.cross.x - straightX,
    breakY: res.cross.y - straightY,
  };
}

// Strike zone (meters)
export const ZONE = { left: -0.2525, right: 0.2525, bottom: 0.48, top: 1.07 };
export function inZone(p: { x: number; y: number }): boolean {
  return p.x >= ZONE.left && p.x <= ZONE.right && p.y >= ZONE.bottom && p.y <= ZONE.top;
}
