// Batting contact model: cursor position + swing timing + ratings -> batted ball.
import { trajOf } from './types';
import { has } from './abilities';
import type { Vec3 } from './field';
import { Rng, clamp } from './rng';
import type { Player, PitchType } from './types';

export type SwingMode = 'meet' | 'power' | 'bunt';

export interface SwingInput {
  mode: SwingMode;
  cursor: { x: number; y: number }; // aim point at plate (meters)
  timingError: number; // seconds: contact time - ball arrival. negative = early
}

export interface ContactCtx {
  batter: Player;
  pitcher: Player;
  pitchType: PitchType;
  pitchSpeedKmh: number;
  ball: { x: number; y: number }; // actual crossing point
  risp: boolean;
  strikes: number;
  balls: number;
}

export interface ContactResult {
  kind: 'miss' | 'foul' | 'inplay';
  quality: number;
  ev: number; // km/h
  la: number; // deg
  spray: number; // deg, + = right field
  velocity: Vec3;
  spin: Vec3;
  start: Vec3;
}

export function batterSide(p: Player, pitcherThrows: 'L' | 'R'): 'L' | 'R' {
  if (p.bats === 'S') return pitcherThrows === 'R' ? 'L' : 'R';
  return p.bats;
}

/** Condition/fatigue/situational modifiers applied to raw ratings. */
export function effContact(ctx: ContactCtx): { contact: number; power: number } {
  const b = ctx.batter;
  let contact = b.bat.contact;
  let power = b.bat.power;
  const cond = (b.condition - 3) * 3; // -6..+6
  contact += cond; power += cond * 0.6;
  if (ctx.pitcher.throws === 'L') { const m = (b.bat.vsLeft - 50) / 10; contact += m; power += m * 0.5; }
  if (ctx.risp) {
    const m = (b.bat.clutch - 50) / 8 + (has(b, 'clutchHitter') ? 6 : 0);
    contact += m; power += m * 0.5;
  }
  if (ctx.balls === 0 && ctx.strikes === 0 && has(b, 'firstPitch')) { contact += 5; power += 4; }
  if (ctx.pitcher.abilities.includes('vsLeftKiller') && batterSide(b, ctx.pitcher.throws) === 'L') { contact -= 5; power -= 3; }
  const fat = b.fatigue > 60 ? (b.fatigue - 60) / 8 : 0;
  contact -= fat; power -= fat;
  return { contact: clamp(contact, 1, 110), power: clamp(power, 1, 110) };
}

export function cursorRadius(contact: number, mode: SwingMode, avgHitter: boolean): number {
  const base = 0.075 + contact * 0.00105 + (avgHitter ? 0.015 : 0);
  return base * (mode === 'power' ? 0.66 : mode === 'bunt' ? 1.35 : 1.0);
}

export function timingWindow(contact: number, mode: SwingMode): number {
  const w = 0.03 + contact * 0.00022;
  return mode === 'power' ? w * 0.85 : mode === 'bunt' ? w * 2.4 : w;
}

const DEG = Math.PI / 180;

/**
 * Bat-shaped meet cursor. `cursor` is the sweet spot on the barrel; the bat extends
 * a little past it (tip) and mostly toward the batter (handle), sloping slightly down.
 */
export interface BatGeom { R: number; tip: number; handle: number; ux: number; uy: number; r0: number }
export function batGeom(contact: number, mode: SwingMode, avgHitter: boolean, side: 'L' | 'R'): BatGeom {
  const r0 = cursorRadius(contact, 'meet', avgHitter);
  const R = r0 * 0.54 * (mode === 'power' ? 0.78 : mode === 'bunt' ? 1.25 : 1);
  const L = (0.24 + contact * 0.0012 + (avgHitter ? 0.03 : 0)) * (mode === 'power' ? 0.88 : 1);
  const dirX = side === 'R' ? -1 : 1; // the RHB stands on -x (catcher's view: left)
  const slope = mode === 'bunt' ? 0 : -0.22;
  const n = Math.hypot(1, slope);
  return { R, tip: L * 0.28, handle: L * 0.72, ux: dirX / n, uy: slope / n, r0 };
}

/** Where the ball meets the bat: along-bat position t (0 = sweet spot, <0 tip, >0 handle side) and offsets. */
export function batHit(g: BatGeom, cursor: { x: number; y: number }, ball: { x: number; y: number }) {
  const dx = ball.x - cursor.x;
  const dy = ball.y - cursor.y;
  const along = dx * g.ux + dy * g.uy;
  const a = clamp(along, -g.tip, g.handle);
  const ex = dx - a * g.ux;
  const ey = dy - a * g.uy;
  const dist = Math.hypot(ex, ey);
  // vertical offset of the ball relative to the bat at that point
  const v = ey / g.R;
  return { along, d: dist / g.R, v, outside: along < -g.tip - g.R * 0.3, jam: Math.max(0, along) / g.handle };
}

export function resolveContact(input: SwingInput, ctx: ContactCtx, rng: Rng): ContactResult {
  const { contact, power } = effContact(ctx);
  const b = ctx.batter;
  const side = batterSide(b, ctx.pitcher.throws);
  // pitch "kire" / "nobi" make it harder to square up: thinner effective bat
  const kire = ctx.pitcher.abilities.includes('kire') && ctx.pitchType !== 'FF' ? 0.9 : 1;
  const nobi = ctx.pitcher.abilities.includes('nobi') && ctx.pitchType === 'FF' ? 0.92 : 1;
  const g = batGeom(contact, input.mode, has(b, 'avgHitter'), side);
  g.R *= kire * nobi;
  const hit = batHit(g, input.cursor, ctx.ball);
  // d: 0 on the bat's centre line, 1 at its edge. Contact off the sweet spot (toward the handle) is jammed.
  const d = hit.d;
  const jam = hit.jam; // 0 sweet spot .. 1 handle
  const dx = ctx.ball.x - input.cursor.x;
  // launch-angle response is calibrated to the meet-cursor scale (independent of bat thickness)
  const Ry = g.r0 * 0.8;
  const dy = hit.v * g.R;
  const Rx = g.handle;
  const W = timingWindow(contact, input.mode);
  const tn = input.timingError / W;
  const pullSign = side === 'R' ? -1 : 1;
  const start: Vec3 = { x: ctx.ball.x, y: ctx.ball.y, z: -0.2 };
  const empty: ContactResult = { kind: 'miss', quality: 0, ev: 0, la: 0, spray: 0, velocity: { x: 0, y: 0, z: 0 }, spin: { x: 0, y: 0, z: 0 }, start };

  if (input.mode === 'bunt') {
    if (d > 1.05 || Math.abs(tn) > 2.2) return empty;
    const q = clamp(1 - d * 0.7 - Math.abs(tn) * 0.15, 0, 1);
    if (q < 0.15 || (dy > Ry * 0.55 && rng.chance(0.6))) return { ...empty, kind: 'foul', quality: q };
    const ev = rng.range(18, 34) * (1.1 - q * 0.4);
    const la = clamp(-14 + (dy / Ry) * 30 + rng.normal(0, 6), -35, 45);
    const spray = clamp((dx / Rx) * 20 + pullSign * tn * 12 + rng.normal(0, 9), -50, 50);
    return build('inplay', q, ev, la, spray, start, 0);
  }

  if (d > 1 || hit.outside || Math.abs(tn) > 2.0) return empty;
  const sweet = (1 - d) * (1 - jam * 0.55);
  const tq = clamp(1 - Math.abs(tn) / 2.0, 0, 1);
  let q = clamp(sweet * 0.62 + tq * 0.38, 0, 1);
  // foul tips / foul back on weak contact
  const gritBonus = has(b, 'grit') && ctx.strikes === 2 ? 0.1 : 0;
  if (q < 0.36 + gritBonus) return { ...empty, kind: 'foul', quality: q };
  // timing far off -> hooked/sliced foul
  if (Math.abs(tn) > 0.95 && rng.chance(0.85)) {
    const spray = pullSign * (tn < 0 ? 1 : -1) * rng.range(48, 80);
    return build('foul', q, 90 + power * 0.3, rng.range(-5, 40), spray, start, 0);
  }
  // Exit velocity (km/h)
  const base = input.mode === 'power' ? 142 + power * 0.72 : 138 + power * 0.5 + contact * 0.1;
  let ev = base * (0.5 + 0.5 * Math.pow(q, 0.7)) + (ctx.pitchSpeedKmh - 135) * 0.12 + rng.normal(0, 3.5);
  if (ctx.pitcher.abilities.includes('heavyBall')) ev -= 7;
  if (jam > 0.45) ev -= (jam - 0.45) * 40; // jammed near the handle
  // spray angle
  const inside = clamp((side === 'R' ? -ctx.ball.x : ctx.ball.x) / 0.25, -1.5, 1.5);
  let spray = pullSign * (-tn * 30 + inside * 10) + rng.normal(0, 7);
  const pulled = spray * pullSign > 8;
  const oppo = spray * pullSign < -8;
  if (pulled && has(b, 'pullHitter')) ev += 6;
  if (oppo) ev -= has(b, 'sprayHitter') ? 0 : 6;
  // launch angle: ball above cursor -> bat strikes under ball -> lifted
  const v = dy / Ry;
  let la = 11 + v * 40 + rng.normal(0, 6);
  if (has(b, 'powerHitter') && q > 0.55) la += 5;
  if (input.mode === 'power') la += 3;
  la += (trajOf(b) - 2.5) * 2.5; // 弾道 (平均的な打者でほぼ0)
  la = clamp(la, -40, 75);
  ev = clamp(ev, 30, 192);
  spray = clamp(spray, -88, 88);
  const kind = Math.abs(spray) > 45 ? 'foul' : 'inplay';
  // sidespin hooks toward pull side for pulled balls
  const sideSpin = spray * 1.2;
  return build(kind, q, ev, la, spray, start, sideSpin);
}

function build(kind: ContactResult['kind'], q: number, ev: number, la: number, spray: number, start: Vec3, sideSpin: number): ContactResult {
  const v = ev / 3.6;
  const dir = { x: Math.sin(spray * DEG) * Math.cos(la * DEG), y: Math.sin(la * DEG), z: -Math.cos(spray * DEG) * Math.cos(la * DEG) };
  const velocity = { x: dir.x * v, y: dir.y * v, z: dir.z * v };
  // backspin axis = dir x up (normalized horizontal)
  const ax = { x: -dir.z, z: dir.x };
  const an = Math.hypot(ax.x, ax.z) || 1;
  const back = la > 0 ? 120 + Math.min(la, 40) * 3.5 : la * 5; // rad/s
  const spin = { x: (ax.x / an) * back, y: sideSpin, z: (ax.z / an) * back };
  return { kind, quality: q, ev, la, spray, velocity, spin, start };
}
