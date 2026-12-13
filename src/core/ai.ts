// Pitch execution, umpire, and CPU decision making (pitching, batting, base running, managing).
import { type ContactResult, type SwingInput, type SwingMode, batterSide, resolveContact } from './batting';
import type { Match, Side, TeamGame } from './match';
import { type PitchTrajectory, ZONE, computePitch, inZone } from './physics';
import { Rng, clamp } from './rng';
import type { Difficulty, PitchType, Player } from './types';
import { runSpeed, throwSpeed } from './play';

export interface PitchChoice {
  type: PitchType;
  target: { x: number; y: number };
}

export type PitchCall = 'ball' | 'called' | 'swinging' | 'foul' | 'hbp' | 'inplay' | 'buntfoul';

export interface PitchResult {
  call: PitchCall;
  contact?: ContactResult;
  swing?: SwingInput | null;
  wild?: boolean; // wild pitch / passed ball
}

const DIFF_SKILL: Record<Difficulty, number> = { 1: 1.75, 2: 1.35, 3: 1.0, 4: 0.82, 5: 0.68 };
export function cpuSkill(d: Difficulty): number { return DIFF_SKILL[d]; }

export function currentVelocity(m: Match, p: Player): number {
  const f = m.pitcherFatigue(p.id);
  const cond = (p.condition - 3) * 0.8;
  let v = (p.pit?.velocity ?? 125) - Math.max(0, f - 0.55) * 14 + cond;
  if (p.abilities.includes('pinchMaster') && m.risp()) v += 1.5;
  return v;
}

/** Control scatter (meters, 1 sd) for the current pitcher */
export function controlSd(m: Match, p: Player): number {
  const ctl = p.pit?.control ?? 30;
  const f = m.pitcherFatigue(p.id);
  let sd = 0.07 + (100 - ctl) * 0.0016;
  sd *= 1 + Math.max(0, f - 0.6) * 1.4;
  if (m.risp()) sd *= p.abilities.includes('pinchMaster') ? 0.85 : 1 + (50 - (p.pit?.mental ?? 50)) * 0.004;
  const catcher = Object.entries(m.def.pos).find(([id, pos]) => pos === 'C' && m.isActive(m.def, id));
  if (catcher && m.p(catcher[0]).abilities.includes('catcherLead')) sd *= 0.9;
  sd *= 1 - (p.condition - 3) * 0.04;
  return sd;
}

export function breakMul(p: Player): number {
  return 0.75 + (p.pit?.breaking ?? 40) * 0.006 + (p.abilities.includes('kire') ? 0.08 : 0);
}

export function executePitch(m: Match, choice: PitchChoice, rng: Rng): { traj: PitchTrajectory; actual: { x: number; y: number } } {
  const p = m.pitcher;
  const sd = controlSd(m, p);
  let ny = rng.normal(0, sd);
  if (p.abilities.includes('lowBall') && choice.target.y < 0.7) ny *= 0.7;
  const actual = { x: choice.target.x + rng.normal(0, sd), y: choice.target.y + ny };
  const ars = p.pitches.find((a) => a.type === choice.type) ?? { type: 'FF' as PitchType, level: 0 };
  const traj = computePitch({
    type: ars.type,
    level: ars.level,
    velocityKmh: currentVelocity(m, p) + rng.normal(0, 1.2),
    throws: p.throws,
    target: actual,
    breakMul: breakMul(p),
    nobi: p.abilities.includes('nobi'),
    seed: rng.int(0, 1e9),
  });
  return { traj, actual };
}

/** Umpire + batter interaction for a pitch. swing = null means take. */
export function judgePitch(m: Match, traj: PitchTrajectory, swing: SwingInput | null, rng: Rng): PitchResult {
  const b = m.batter;
  const side = batterSide(b, m.pitcher.throws);
  const c = traj.cross;
  // hit by pitch: ball crosses inside the batter's body area
  const bodyX = side === 'R' ? -1 : 1;
  const insideDist = c.x * bodyX; // positive toward batter
  const hitBody = insideDist > 0.55 && insideDist < 0.95 && c.y > 0.25 && c.y < 1.75;
  if (swing) {
    const contact = resolveContact(swing, {
      batter: b, pitcher: m.pitcher, pitchType: traj.type, pitchSpeedKmh: traj.speedKmh, ball: c,
      risp: m.risp(), strikes: m.s.strikes, balls: m.s.balls,
    }, rng);
    if (contact.kind === 'miss') {
      if (swing.mode === 'bunt') {
        // pulled-back bunt on a ball = ball
        if (!inZone(c)) return hitBody ? { call: 'hbp', swing } : { call: 'ball', swing, wild: wildCheck(m, c, rng) };
        return { call: 'swinging', swing };
      }
      return { call: 'swinging', swing, wild: wildCheck(m, c, rng) };
    }
    if (contact.kind === 'foul') return { call: swing.mode === 'bunt' ? 'buntfoul' : 'foul', contact, swing };
    return { call: 'inplay', contact, swing };
  }
  if (hitBody) return { call: 'hbp' };
  // umpire: ball edge touching the zone counts
  if (inZone(c)) return { call: 'called' };
  return { call: 'ball', wild: wildCheck(m, c, rng) };
}

function wildCheck(m: Match, c: { x: number; y: number }, rng: Rng): boolean {
  if (!m.s.bases.some(Boolean)) return false;
  if (c.y > 0.18 && Math.abs(c.x) < 0.75 && c.y < 1.6) return false;
  const catcher = Object.entries(m.def.pos).find(([id, pos]) => pos === 'C' && m.isActive(m.def, id));
  const skill = catcher ? m.p(catcher[0]).bat.catching : 50;
  return rng.chance(clamp(0.6 - skill * 0.004, 0.08, 0.6));
}

// ---------------- CPU pitching ----------------
const LOC = {
  middle: { x: 0, y: 0.78 },
};

export function cpuPitchChoice(m: Match, rng: Rng, diff: Difficulty): PitchChoice {
  const p = m.pitcher;
  const b = m.batter;
  const s = m.s;
  const ahead = s.strikes > s.balls;
  const behind = s.balls > s.strikes && s.balls >= 2;
  const side = batterSide(b, p.throws);
  const away = side === 'R' ? 1 : -1; // +x is away from a right-handed batter
  // pitch type weights
  const types = p.pitches.map((a) => a.type);
  const weights = p.pitches.map((a) => {
    if (a.type === 'FF') return behind ? 60 : ahead ? 25 : 42;
    let w = 6 + a.level * 6;
    if (ahead) w *= 1.5;
    if (behind) w *= 0.55;
    return w;
  });
  // smarter CPUs avoid repeating the same pitch to the same spot
  const type = rng.weighted(types, weights);
  // target selection
  const smart = diff >= 4 ? 0.85 : diff === 3 ? 0.6 : diff === 2 ? 0.4 : 0.25;
  const corners = [
    { x: 0.24 * away, y: 0.52 }, { x: -0.22 * away, y: 0.53 }, { x: 0.24 * away, y: 1.02 }, { x: -0.22 * away, y: 1.0 },
    { x: 0.25 * away, y: 0.78 }, { x: 0, y: 0.5 }, { x: -0.23 * away, y: 0.78 },
  ];
  const chase = [
    { x: 0.34 * away, y: 0.5 }, { x: 0.05, y: 0.33 }, { x: 0.25 * away, y: 0.36 }, { x: -0.12 * away, y: 1.2 },
  ];
  let target: { x: number; y: number };
  const breaking = ['FK', 'SP', 'CU', 'SL', 'SI', 'CH'].includes(type);
  if (ahead && s.strikes === 2 && rng.chance(0.55 * smart + 0.15)) {
    target = breaking ? (type === 'SL' || type === 'CT' ? { x: 0.32 * away, y: 0.45 } : { x: rng.range(-0.1, 0.1), y: 0.3 }) : rng.pick(chase);
  } else if (rng.chance(smart)) {
    target = rng.pick(corners);
    // exploit the human's weak zones (learned from their swings)
    if (diff >= 3 && m.s.humanSwingLog.length > 12 && rng.chance(0.4)) {
      const weak = weakSpot(m);
      if (weak) target = weak;
    }
  } else {
    target = { x: rng.range(-0.2, 0.2), y: rng.range(0.55, 1.0) };
  }
  if (behind && s.balls === 3) target = { x: target.x * 0.5, y: clamp(target.y, 0.6, 0.95) };
  void LOC;
  return { type, target };
}

function weakSpot(m: Match): { x: number; y: number } | null {
  // find zone cell where the human swung at a ball outside, or took strikes
  const log = m.s.humanSwingLog.slice(-60);
  const cells: Record<string, { n: number; bad: number; x: number; y: number }> = {};
  for (const e of log) {
    const k = `${Math.round(e.x / 0.17)}_${Math.round((e.y - 0.78) / 0.2)}`;
    const c = (cells[k] ??= { n: 0, bad: 0, x: Math.round(e.x / 0.17) * 0.17, y: 0.78 + Math.round((e.y - 0.78) / 0.2) * 0.2 });
    c.n++;
    if ((e.swung && !e.inZone) || (!e.swung && e.inZone)) c.bad++;
  }
  let best: { x: number; y: number } | null = null;
  let bestR = 0.35;
  for (const c of Object.values(cells)) {
    if (c.n < 3) continue;
    const r = c.bad / c.n;
    if (r > bestR) { bestR = r; best = { x: clamp(c.x, -0.35, 0.35), y: clamp(c.y, 0.3, 1.2) }; }
  }
  return best;
}

// ---------------- CPU batting ----------------
export interface OffenseTactic { kind: 'normal' | 'bunt' | 'hitrun' | 'steal' | 'wait' | 'power' | 'meet' }

export function cpuSwing(m: Match, traj: PitchTrajectory, rng: Rng, diff: Difficulty, tactic: OffenseTactic = { kind: 'normal' }): SwingInput | null {
  const b = m.batter;
  const s = m.s;
  const skill = DIFF_SKILL[diff];
  const eye = b.bat.eye;
  const c = traj.cross;
  const brk = Math.hypot(traj.breakX, traj.breakY);
  const readSd = (0.03 + (100 - eye) * 0.0006 + brk * 0.04) * skill;
  const perceived = { x: c.x + rng.normal(0, readSd), y: c.y + rng.normal(0, readSd) };
  const pin = inZone(perceived);
  if (tactic.kind === 'wait') return null;
  if (tactic.kind === 'bunt') {
    if (!pin && s.strikes < 2 && rng.chance(0.75)) return null;
    return { mode: 'bunt', cursor: { x: c.x + rng.normal(0, 0.05 * skill), y: c.y + rng.normal(0, 0.04 * skill) }, timingError: rng.normal(0, 0.03) };
  }
  let swingP: number;
  if (pin) {
    swingP = 0.74;
    if (s.strikes === 2) swingP = 0.93;
    if (s.balls === 3 && s.strikes < 2) swingP = 0.45;
    if (s.balls === 3 && s.strikes === 0) swingP = 0.15;
    if (s.balls === 0 && s.strikes === 0) swingP = 0.6 + (b.abilities.includes('firstPitch') ? 0.2 : 0);
  } else {
    const far = Math.max(Math.abs(perceived.x) - ZONE.right, ZONE.bottom - perceived.y, perceived.y - ZONE.top, 0);
    swingP = Math.max(0, 0.44 - eye * 0.0032 - far * 2.2) * skill;
    if (s.strikes === 2) swingP += 0.18 * skill;
  }
  if (tactic.kind === 'hitrun') swingP = Math.max(swingP, pin ? 0.95 : 0.55);
  if (!rng.chance(clamp(swingP, 0, 0.98))) return null;
  // aim and timing
  const contact = b.bat.contact;
  const aimSd = (0.045 + (100 - contact) * 0.00072) * skill * (1 + brk * 0.35);
  // off-speed pitches fool timing unless read correctly
  const ffSpeed = currentVelocity(m, m.pitcher);
  const speedDiff = (ffSpeed - traj.speedKmh) / 20;
  const fooled = rng.chance(clamp(0.5 - eye * 0.003, 0.15, 0.5) * skill);
  const tBias = fooled ? -0.022 * speedDiff : 0;
  const tSd = (0.017 + (100 - contact) * 0.00022) * skill;
  let mode: SwingMode = 'meet';
  if (tactic.kind === 'power') mode = 'power';
  else if (tactic.kind === 'meet') mode = 'meet';
  else if (b.bat.power > b.bat.contact + 8 && s.strikes < 2 && s.balls >= s.strikes) mode = 'power';
  else if (b.bat.power > 75 && s.strikes < 2) mode = 'power';
  return {
    mode,
    cursor: { x: c.x + rng.normal(0, aimSd), y: c.y + rng.normal(0, aimSd * 0.8) },
    timingError: rng.normal(tBias, tSd),
  };
}

// ---------------- base running / steals ----------------
export function stealTimes(m: Match, from: number, pitchCrossT: number, rng: Rng, head = 0): { runner: number; defense: number } {
  const id = m.s.bases[from - 1]!;
  const r = m.p(id);
  const lead = from === 2 ? 5.5 : 3.8;
  const jump = 0.3 - r.bat.speed * 0.0012 - (r.abilities.includes('basestealer') ? 0.08 : 0) + rng.normal(0, 0.07) - head;
  const runner = jump + 0.75 + (27.43 - lead) / runSpeed(r);
  const p = m.pitcher;
  const delivery = 1.42 - (p.pit?.mental ?? 50) * 0.0018 + rng.normal(0, 0.04);
  const cid = Object.entries(m.def.pos).find(([cid2, pos]) => pos === 'C' && m.isActive(m.def, cid2))?.[0];
  const c = cid ? m.p(cid) : m.pitcher;
  const pop = 0.78 - c.bat.catching * 0.0018;
  const throwDist = from === 1 ? 38.8 : from === 2 ? 27.43 : 0.5;
  const defense = delivery + pitchCrossT + pop + throwDist / throwSpeed(c) + 0.15 + rng.normal(0, 0.07);
  return { runner, defense };
}

export function cpuStealDecision(m: Match, rng: Rng, diff: Difficulty): number | null {
  const s = m.s;
  if (s.bases[0] && !s.bases[1]) {
    const r = m.p(s.bases[0]);
    if (r.bat.speed < 62 || s.strikes === 2 && s.outs === 2) return null;
    const score = (r.bat.speed - 60) / 40 + (r.abilities.includes('basestealer') ? 0.25 : 0);
    const diffScore = Math.abs(m.s.score.away - m.s.score.home);
    if (diffScore > 4) return null;
    if (rng.chance(clamp(score * 0.09 * (0.7 + diff * 0.1), 0, 0.15))) return 1;
  }
  if (s.bases[1] && !s.bases[2] && s.outs < 2) {
    const r = m.p(s.bases[1]);
    if (r.bat.speed > 80 && rng.chance(0.025)) return 2;
  }
  return null;
}

export function cpuOffenseTactic(m: Match, rng: Rng, diff: Difficulty): OffenseTactic {
  const s = m.s;
  const b = m.batter;
  const late = s.inning >= Math.max(1, s.settings.innings - 2);
  const scoreDiff = m.offSide === 'away' ? s.score.away - s.score.home : s.score.home - s.score.away;
  // sacrifice bunt: runner on 1B or 2B, no outs, weak hitter or close late game
  if (s.outs === 0 && (s.bases[0] || s.bases[1]) && !s.bases[2] && s.strikes < 2) {
    const weak = b.bat.contact + b.bat.power < 95 || b.isPitcher;
    const close = late && Math.abs(scoreDiff) <= 1;
    if ((weak && rng.chance(diff >= 3 ? 0.55 : 0.3)) || (close && rng.chance(0.35))) return { kind: 'bunt' };
  }
  if (s.balls === 3 && s.strikes === 0 && rng.chance(0.7)) return { kind: 'wait' };
  if (s.bases[0] && !s.bases[1] && s.outs < 2 && s.balls > s.strikes && b.bat.contact > 60 && rng.chance(0.06)) return { kind: 'hitrun' };
  return { kind: 'normal' };
}

/** Should the CPU defense intentionally walk the batter? */
export function cpuIntentionalWalk(m: Match): boolean {
  const s = m.s;
  if (s.balls !== 0 || s.strikes !== 0) return false;
  if (!(s.bases[1] || s.bases[2]) || s.bases[0]) return false;
  const late = s.inning >= s.settings.innings - 1;
  const b = m.batter;
  const next = m.onDeck();
  const close = Math.abs(s.score.away - s.score.home) <= 1;
  return late && close && s.outs < 2 && b.bat.power + b.bat.contact > 150 && next.bat.power + next.bat.contact < 120;
}

/** CPU pitcher change logic (manager). Returns reliever id or null. */
export function cpuPitcherChange(m: Match): string | null {
  const tg = m.def;
  const p = m.pitcher;
  const f = m.pitcherFatigue(p.id);
  const ps = tg.pit[p.id];
  const s = m.s;
  const runsAllowed = ps ? ps.R : 0;
  const leading = (m.defSide === 'home' ? s.score.home - s.score.away : s.score.away - s.score.home);
  const lastInning = s.inning >= s.settings.innings;
  let change = false;
  if (f > 1.0) change = true;
  else if (f > 0.85 && m.risp()) change = true;
  else if (runsAllowed >= 6 && s.balls === 0 && s.strikes === 0) change = true;
  // closer in the save situation
  if (!change && lastInning && leading > 0 && leading <= 3 && s.outs === 0 && s.balls === 0 && s.strikes === 0 && p.role !== 'CL' && tg.pitcherId === tg.starterId && f > 0.6) change = true;
  if (!change) return null;
  const closer = lastInning && leading > 0 && leading <= 3;
  return m.bestReliever(tg, closer) ?? null;
}

/** CPU pinch hitter for the pitcher late in close games (no DH) or very weak hitters */
export function cpuPinchHit(m: Match): string | null {
  const s = m.s;
  const tg = m.off;
  const b = m.batter;
  if (s.inning < s.settings.innings - 2 || s.settings.innings < 6) return null;
  const bench = m.available(tg, tg.bench).map((id) => m.p(id)).filter((p) => !p.isPitcher);
  if (!bench.length) return null;
  const best = bench.sort((a, b2) => (b2.bat.contact + b2.bat.power) - (a.bat.contact + a.bat.power))[0];
  const val = (p: Player) => p.bat.contact + p.bat.power;
  if ((b.isPitcher && m.risp()) || (b.isPitcher && s.inning >= s.settings.innings - 1)) return best.id;
  if (m.risp() && val(best) > val(b) + 35) return best.id;
  return null;
}

export function cpuPinchRun(m: Match): { base: number; id: string } | null {
  const s = m.s;
  if (s.inning < s.settings.innings || !(s.score.away === s.score.home || Math.abs(s.score.away - s.score.home) === 1)) return null;
  const tg = m.off;
  const bench = m.available(tg, tg.bench).map((id) => m.p(id)).filter((p) => !p.isPitcher && p.bat.speed >= 75);
  if (!bench.length) return null;
  for (const base of [2, 1]) {
    const id = s.bases[base - 1];
    if (id && m.p(id).bat.speed < 45) return { base, id: bench[0].id };
  }
  return null;
}

export function sideOf(m: Match, tg: TeamGame): Side {
  return m.s.away === tg ? 'away' : 'home';
}
