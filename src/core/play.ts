// Ball-in-play resolution. Uses the simulated ball flight plus fielder / runner / throw
// timing to decide outs, hits, errors and runner advancement, and records a timeline
// that the 3D renderer replays.
import { has } from './abilities';
import type { ContactResult } from './batting';
import {
  BASES, DEFAULT_SPOTS, type StadiumSpec, type Vec3, dist2, horizDist, sprayAngle,
} from './field';
import { type FlightResult, type Sample, positionAt, simulateBattedBall } from './physics';
import { Rng, clamp } from './rng';
import type { Env } from './weather';
import type { FieldPos, Player } from './types';

export type AnimName =
  | 'idle' | 'ready' | 'run' | 'jog' | 'field' | 'catch' | 'dive' | 'jump' | 'throw' | 'slide' | 'out' | 'celebrate' | 'cover';

export interface ActorKey { t: number; x: number; z: number; anim: AnimName; face?: { x: number; z: number } }
export interface ActorTrack { id: string; kind: 'fielder' | 'runner'; pos?: FieldPos; keys: ActorKey[] }
export interface PlayEvent {
  t: number;
  type: 'contact' | 'land' | 'catch' | 'drop' | 'field' | 'throw' | 'out' | 'safe' | 'score' | 'homerun' | 'wall' | 'error' | 'foul' | 'dive' | 'jump';
  base?: number;
  text?: string;
  playerId?: string;
}
export interface Timeline {
  duration: number;
  ball: Sample[];
  actors: ActorTrack[];
  events: PlayEvent[];
  landing?: { x: number; z: number; t: number };
  holdBall?: { from: number; actorId: string }[]; // ball is in someone's glove
}

export type BatterResult =
  | 'single' | 'double' | 'triple' | 'hr' | 'out' | 'fc' | 'error' | 'sac' | 'sf' | 'foul' | 'dp';
export type HitType = 'GB' | 'LD' | 'FB' | 'PU' | 'BU';

export interface PlayOutcome {
  timeline: Timeline;
  outs: number; // outs recorded on the play
  runs: string[]; // ids of players who scored
  bases: (string | null)[]; // [1B, 2B, 3B] after the play
  result: BatterResult;
  hitType: HitType;
  fielder?: FieldPos;
  errorBy?: FieldPos;
  rbi: number;
  earned: boolean;
  description: string;
  caught: boolean;
  outPlayers: string[];
}

const INFIELDERS: FieldPos[] = ['P', 'C', '1B', '2B', '3B', 'SS'];

export interface Defender { pos: FieldPos; player: Player; spot: Vec3 }

export interface PlayDeciders {
  /** Human chooses the throw target (1=1B,2=2B,3=3B,4=home). Return -1 to hold the ball. */
  throwTarget?: (info: { t: number; fielder: FieldPos; options: number[]; suggested: number }) => Promise<number>;
  /** Human decides whether runners attempt to advance (tag up or extra base). */
  advance?: (info: { t: number; kind: 'tagup' | 'extra'; runners: { id: string; from: number; to: number }[]; suggested: boolean }) => Promise<boolean>;
}

export interface PlayInput {
  contact: ContactResult;
  flight?: FlightResult;
  defense: Defender[];
  batter: Player;
  runners: (Player | null)[]; // [1B, 2B, 3B]
  outs: number;
  stadium: StadiumSpec;
  rng: Rng;
  bunt?: boolean;
  runnersGoing?: boolean; // steal / hit-and-run head start
  deciders?: PlayDeciders;
  aggression?: number; // CPU running aggression 0..1
  env?: Env; // wind / wet field
}

// ---------- tunables ----------
export function runSpeed(p: Player): number {
  return 6.9 + p.bat.speed * 0.024 + (has(p, 'baserunning') ? 0.25 : 0);
}
export function fielderSpeed(p: Player): number {
  return 6.0 + p.bat.speed * 0.022 + (has(p, 'goldGlove') ? 0.35 : 0);
}
export function throwSpeed(p: Player): number {
  const arm = p.isPitcher && p.pit ? Math.max(p.bat.arm, (p.pit.velocity - 100) * 1.2) : p.bat.arm;
  return 26 + arm * 0.15 + (has(p, 'laserArm') ? 3 : 0);
}
function transfer(p: Player): number {
  return 0.85 - p.bat.fielding * 0.0035;
}
const ACCEL = 0.55; // seconds lost accelerating from standstill


function basePoint(b: number): Vec3 {
  return BASES[b % 4];
}


const POS_JP: Record<FieldPos, string> = {
  P: 'ピッチャー', C: 'キャッチャー', '1B': 'ファースト', '2B': 'セカンド', '3B': 'サード', SS: 'ショート', LF: 'レフト', CF: 'センター', RF: 'ライト',
};

interface RunnerState {
  player: Player;
  start: number; // 0 = batter, 1..3
  target: number; // final base reached (1..4); 0 if out
  out: boolean;
  outAt?: number; // base where out
  outT?: number;
  leaveT: number; // time when started running
  scoredT?: number;
  path: ActorKey[];
}

export async function resolvePlay(inp: PlayInput): Promise<PlayOutcome> {
  const { contact, rng, stadium } = inp;
  const flight = inp.flight ?? simulateBattedBall(contact.start, contact.velocity, contact.spin, stadium, 14, inp.env);
  const tl: Timeline = { duration: 0, ball: [], actors: [], events: [{ t: 0, type: 'contact' }] };
  const def = new Map<FieldPos, Defender>(inp.defense.map((d) => [d.pos, d]));
  const hitType: HitType = inp.bunt ? 'BU' : contact.la < 8 ? 'GB' : contact.la < 22 ? 'LD' : contact.la < 50 ? 'FB' : 'PU';

  // ---- fielder tracks start at their spots ----
  const ftrack = new Map<FieldPos, ActorTrack>();
  for (const d of inp.defense) {
    const tr: ActorTrack = { id: d.player.id, kind: 'fielder', pos: d.pos, keys: [{ t: 0, x: d.spot.x, z: d.spot.z, anim: 'ready' }] };
    ftrack.set(d.pos, tr);
    tl.actors.push(tr);
  }
  const moveFielder = (pos: FieldPos, t0: number, t1: number, to: { x: number; z: number }, anim: AnimName = 'run', endAnim: AnimName = 'ready') => {
    const tr = ftrack.get(pos)!;
    const last = tr.keys[tr.keys.length - 1];
    if (t0 > last.t) tr.keys.push({ t: t0, x: last.x, z: last.z, anim: last.anim === 'ready' ? 'ready' : last.anim });
    tr.keys.push({ t: Math.max(t0 + 0.05, t1 - 0.01), x: to.x, z: to.z, anim });
    tr.keys.push({ t: Math.max(t0 + 0.06, t1), x: to.x, z: to.z, anim: endAnim });
  };
  const fielderPosAt = (pos: FieldPos): { x: number; z: number } => {
    const k = ftrack.get(pos)!.keys;
    const l = k[k.length - 1];
    return { x: l.x, z: l.z };
  };

  // ---- foul ball handling ----
  const isFoulContact = contact.kind === 'foul';

  // ---- home run ----
  if (flight.homeRun && !isFoulContact) {
    tl.ball = flight.samples;
    tl.events.push({ t: flight.fenceT ?? 3, type: 'homerun', text: 'ホームラン！' });
    const runs: string[] = [];
    const runners: RunnerState[] = [];
    const all: { p: Player; b: number }[] = [];
    for (let b = 3; b >= 1; b--) if (inp.runners[b - 1]) all.push({ p: inp.runners[b - 1]!, b });
    all.push({ p: inp.batter, b: 0 });
    for (const r of all) {
      const rs: RunnerState = { player: r.p, start: r.b, target: 4, out: false, leaveT: 0.3, path: [] };
      trotPath(rs, 0.4, 5.2);
      runs.push(r.p.id);
      runners.push(rs);
    }
    pushRunnerTracks(tl, runners);
    // outfielders drift to wall
    const land = flight.landing!;
    for (const pos of ['LF', 'CF', 'RF'] as FieldPos[]) {
      const s = def.get(pos)!.spot;
      const towards = { x: s.x + (land.x - s.x) * 0.35, z: s.z + (land.z - s.z) * 0.35 };
      moveFielder(pos, 0.3, 3.5, towards, 'run', 'idle');
    }
    tl.duration = Math.max(flight.endT + 1.5, ...runners.map((r) => r.path[r.path.length - 1].t)) + 0.5;
    const n = runs.length;
    return {
      timeline: tl, outs: 0, runs, bases: [null, null, null], result: 'hr', hitType, rbi: n, earned: true,
      description: n === 4 ? '満塁ホームラン！' : n > 1 ? `${n}ランホームラン！` : 'ソロホームラン！', caught: false, outPlayers: [],
    };
  }

  // ---- find fly-ball catch ----
  const reaction = (p: Player, pos: FieldPos) => (['LF', 'CF', 'RF'].includes(pos) ? 0.3 : 0.18) + (100 - p.bat.fielding) * 0.002;
  type Catch = { pos: FieldPos; t: number; pt: Sample; margin: number };
  let bestCatch: Catch | null = null;
  const airEnd = flight.landing ? flight.landing.t : flight.endT;
  for (const d of inp.defense) {
    const sp = fielderSpeed(d.player);
    const re = reaction(d.player, d.pos);
    for (const s of flight.samples) {
      if (s.t > airEnd) break;
      if (s.t < 0.25) continue;
      if (s.y > 2.7 || s.y < 0.15) continue;
      // foul balls in the stands can't be caught
      if (Math.abs(sprayAngle(s)) > Math.PI / 4) {
        const depth = Math.abs(Math.sin(Math.abs(sprayAngle(s)) - Math.PI / 4)) * horizDist(s);
        if (depth > 14 || (s.z > 0 && horizDist(s) > 16)) continue;
      }
      const need = re + 0.3 + Math.max(0, dist2(d.spot, s) - 0.8) / sp;
      const reachBonus = 0.15 + (has(d.player, 'goldGlove') ? 0.08 : 0); // dive / jump
      const margin = s.t - need;
      if (margin > -reachBonus) {
        if (!bestCatch || s.t < bestCatch.t - 0.05 || (Math.abs(s.t - bestCatch.t) < 0.05 && margin > bestCatch.margin)) {
          bestCatch = { pos: d.pos, t: s.t, pt: s, margin };
        }
        break;
      }
    }
  }

  const runnersPresent = inp.runners.map((r) => !!r);
  const outsBefore = inp.outs;
  const twoOuts = outsBefore === 2;

  // fly ball attempt
  if (bestCatch && hitType !== 'GB' && hitType !== 'BU' && (bestCatch.pt.y > 0.4 || bestCatch.t < airEnd)) {
    const d = def.get(bestCatch.pos)!;
    const routine = bestCatch.margin > 0.25;
    const spectacular = !routine;
    const catchSkill = d.player.bat.catching / 100;
    let pCatch: number;
    if (routine) pCatch = 0.982 + catchSkill * 0.016;
    else pCatch = clamp(0.25 + catchSkill * 0.45 + (bestCatch.margin + 0.32) * 0.9, 0.1, 0.92);
    const caught = rng.chance(pCatch);
    const catchAnim: AnimName = spectacular ? (bestCatch.pt.y > 2.0 ? 'jump' : 'dive') : 'catch';
    moveFielder(bestCatch.pos, reaction(d.player, d.pos), bestCatch.t, bestCatch.pt, 'run', catchAnim);
    tl.landing = flight.landing ? { x: flight.landing.x, z: flight.landing.z, t: flight.landing.t } : undefined;
    // インフィールドフライ: fair pop-up an infielder can catch with ordinary effort, runners on 1B and 2B,
    // fewer than two outs → the batter is out whether or not the ball is caught.
    const infieldFly = !isFoulContact && !flight.foul && (hitType === 'PU' || hitType === 'FB') && routine
      && INFIELDERS.includes(bestCatch.pos) && !!inp.runners[0] && !!inp.runners[1] && inp.outs < 2
      && horizDist(bestCatch.pt) < 45;
    if (infieldFly) tl.events.push({ t: Math.min(1.0, bestCatch.t * 0.5), type: 'field', text: 'インフィールドフライ' });
    if (infieldFly && !caught) {
      // dropped: batter still out, ball is live but runners are not forced; they hold
      tl.ball = trimSamples(flight.samples, bestCatch.t + 0.3);
      tl.events.push({ t: bestCatch.t, type: 'drop', text: '落球' });
      tl.events.push({ t: bestCatch.t + 0.2, type: 'out', playerId: inp.batter.id });
      tl.duration = bestCatch.t + 1.6;
      return {
        timeline: tl, outs: 1, runs: [], bases: inp.runners.map((r) => r?.id ?? null), result: 'out', hitType, fielder: bestCatch.pos, rbi: 0, earned: true,
        description: 'インフィールドフライ（落球）　打者アウト', caught: false, outPlayers: [inp.batter.id],
      };
    }
    if (caught) {
      tl.ball = trimSamples(flight.samples, bestCatch.t);
      tl.events.push({ t: bestCatch.t, type: 'catch', text: spectacular ? (catchAnim === 'jump' ? 'ジャンピングキャッチ！' : 'ダイビングキャッチ！') : undefined, playerId: d.player.id });
      // runners: hold near base before catch, then tag-up decisions
      const o = await afterCatch(inp, tl, d, bestCatch, hitType, flight, isFoulContact, ftrack, moveFielder);
      if (infieldFly) o.description = `インフィールドフライ　${o.description}`;
      return o;
    }
    // dropped
    if (isFoulContact) {
      tl.ball = trimSamples(flight.samples, bestCatch.t + 0.4);
      tl.events.push({ t: bestCatch.t, type: 'drop', text: 'ファウル' });
      tl.duration = bestCatch.t + 1.2;
      return foulOutcome(tl, inp, hitType);
    }
    tl.events.push({ t: bestCatch.t, type: routine ? 'error' : 'drop', text: routine ? 'エラー！' : undefined });
    if (flight.groundRuleDouble) return groundRuleDouble(inp, tl, flight, hitType);
    // ball drops: continue as ball on ground
    return await groundPhase(inp, tl, flight, hitType, def, ftrack, moveFielder, fielderPosAt, routine ? bestCatch.pos : undefined, bestCatch.t + 0.6, bestCatch.pos);
  }

  if (isFoulContact || flight.foul) {
    tl.ball = flight.samples.filter((s) => s.t < 2.5);
    tl.events.push({ t: Math.min(flight.endT, 1.2), type: 'foul', text: 'ファウル' });
    tl.duration = Math.min(flight.endT, 2.2) + 0.4;
    return foulOutcome(tl, inp, hitType);
  }
  void runnersPresent; void twoOuts;
  if (flight.groundRuleDouble) {
    const land = flight.landing!;
    for (const pos of ['LF', 'CF', 'RF'] as FieldPos[]) {
      const sp = def.get(pos)!.spot;
      moveFielder(pos, 0.3, Math.max(1, flight.endT), { x: sp.x + (land.x - sp.x) * 0.5, z: sp.z + (land.z - sp.z) * 0.5 }, 'run', 'idle');
    }
    return groundRuleDouble(inp, tl, flight, hitType);
  }
  return await groundPhase(inp, tl, flight, hitType, def, ftrack, moveFielder, fielderPosAt, undefined, 0, undefined);
}

/** エンタイトルツーベース: dead ball; batter and every runner are awarded two bases. */
function groundRuleDouble(inp: PlayInput, tl: Timeline, flight: FlightResult, hitType: HitType): PlayOutcome {
  tl.ball = flight.samples;
  const deadT = flight.fenceT ?? flight.endT;
  tl.events.push({ t: deadT, type: 'wall', text: 'エンタイトルツーベース' });
  const runs: string[] = [];
  const bases: (string | null)[] = [null, null, null];
  const runners: RunnerState[] = [];
  const all: { p: Player; b: number }[] = [];
  for (let b = 3; b >= 1; b--) if (inp.runners[b - 1]) all.push({ p: inp.runners[b - 1]!, b });
  all.push({ p: inp.batter, b: 0 });
  for (const r of all) {
    const target = Math.min(4, r.b + 2);
    const rs: RunnerState = { player: r.p, start: r.b, target, out: false, leaveT: 0.25, path: [] };
    buildRunPath(rs, { standing: r.b === 0 });
    runners.push(rs);
    if (target === 4) runs.push(r.p.id); else bases[target - 1] = r.p.id;
  }
  pushRunnerTracks(tl, runners);
  tl.duration = Math.max(deadT + 1.5, ...runners.map((r) => r.path[r.path.length - 1].t)) + 0.5;
  return {
    timeline: tl, outs: 0, runs, bases, result: 'double', hitType, rbi: runs.length, earned: true,
    description: runs.length ? `エンタイトルツーベース！ ${runs.length}点` : 'エンタイトルツーベース！', caught: false, outPlayers: [],
  };
}

function foulOutcome(tl: Timeline, inp: PlayInput, hitType: HitType): PlayOutcome {
  return {
    timeline: tl, outs: 0, runs: [], bases: inp.runners.map((r) => r?.id ?? null), result: 'foul', hitType, rbi: 0, earned: true,
    description: 'ファウル', caught: false, outPlayers: [],
  };
}

function trimSamples(s: Sample[], t: number): Sample[] {
  const out = s.filter((x) => x.t <= t);
  out.push(positionAt(s, t));
  return out;
}

function trotPath(rs: RunnerState, t0: number, perBase: number) {
  let t = t0;
  const p0 = basePoint(rs.start);
  rs.path.push({ t: 0, x: p0.x + (rs.start === 0 ? -0.8 : 0), z: p0.z, anim: 'idle' });
  rs.path.push({ t, x: p0.x, z: p0.z, anim: 'jog' });
  for (let b = rs.start + 1; b <= rs.target; b++) {
    t += perBase;
    const p = basePoint(b);
    rs.path.push({ t, x: p.x, z: p.z, anim: b === 4 ? 'celebrate' : 'jog' });
  }
  rs.scoredT = t;
  rs.path.push({ t: t + 1.0, x: rs.start === 0 ? 4 : 6, z: 6, anim: 'celebrate' });
}

function pushRunnerTracks(tl: Timeline, runners: RunnerState[]) {
  for (const r of runners) {
    tl.actors.push({ id: r.player.id, kind: 'runner', keys: r.path });
    if (r.scoredT !== undefined && r.target === 4 && !r.out) tl.events.push({ t: r.scoredT, type: 'score', playerId: r.player.id });
  }
}

/** Build a running path from start base to target base, starting at leaveT, optionally out at outBase/outT. */
function buildRunPath(r: RunnerState, opts: { leadOff?: number; standing?: boolean; slideAtEnd?: boolean }) {
  const p = r.player;
  const v = runSpeed(p);
  const start = basePoint(r.start);
  const keys: ActorKey[] = [];
  const lead = opts.leadOff ?? 0;
  // leadoff position along path to next base
  const nxt = basePoint(r.start + 1);
  const dirx = (nxt.x - start.x) / 27.43;
  const dirz = (nxt.z - start.z) / 27.43;
  const sx = start.x + dirx * lead + (r.start === 0 ? -0.8 : 0);
  const sz = start.z + dirz * lead;
  keys.push({ t: 0, x: sx, z: sz, anim: 'ready' });
  let t = r.leaveT;
  keys.push({ t, x: sx, z: sz, anim: 'run' });
  const end = r.out ? r.outAt! : r.target;
  let cx = sx;
  let cz = sz;
  let first = true;
  for (let b = r.start + 1; b <= end; b++) {
    const bp = basePoint(b);
    const d = Math.hypot(bp.x - cx, bp.z - cz);
    t += (first && opts.standing !== false ? ACCEL : 0) + d / v + (b < end ? 0.15 : 0); // rounding a base costs time
    first = false;
    const last = b === end;
    keys.push({ t, x: bp.x, z: bp.z, anim: last ? (r.out ? 'out' : (opts.slideAtEnd && b > 1 ? 'slide' : 'idle')) : 'run' });
    cx = bp.x; cz = bp.z;
  }
  if (r.out && r.outT !== undefined) {
    // runner reached (or nearly reached) base when tagged/forced
    const lastK = keys[keys.length - 1];
    lastK.t = Math.max(r.outT - 0.05, keys[keys.length - 2].t + 0.2);
    keys.push({ t: lastK.t + 0.6, x: lastK.x, z: lastK.z, anim: 'out' });
    keys.push({ t: lastK.t + 3.0, x: lastK.x * 0.6 + (lastK.x >= 0 ? 8 : -8), z: 5, anim: 'jog' });
  }
  if (!r.out && r.target === 4) {
    r.scoredT = t;
    keys.push({ t: t + 1.5, x: r.player.bats === 'L' ? 5 : -5, z: 6, anim: 'jog' });
  }
  r.path = keys;
}

/** Arrival time of runner at base b (from its start, leaving at leaveT). */
function arrival(r: RunnerState, b: number): number {
  let d = 0;
  for (let k = r.start + 1; k <= b; k++) d += 27.43;
  // runners on base have a lead and a moving start
  if (r.start > 0) d -= r.leaveT < 0 ? 6 : 4;
  return r.leaveT + (r.start > 0 ? 0.3 : ACCEL) + d / runSpeed(r.player) + Math.max(0, b - r.start - 1) * 0.15;
}

function throwPath(from: { x: number; z: number }, to: { x: number; z: number }, t0: number, speed: number, height = 1.6): { samples: Sample[]; t1: number } {
  const d = Math.hypot(to.x - from.x, to.z - from.z);
  const dur = Math.max(0.15, d / speed);
  const samples: Sample[] = [];
  const n = Math.max(3, Math.ceil(dur * 60));
  const arc = Math.min(6, d * 0.04);
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    samples.push({ t: t0 + dur * u, x: from.x + (to.x - from.x) * u, y: height + arc * 4 * u * (1 - u) - 0.4 * u, z: from.z + (to.z - from.z) * u });
  }
  return { samples, t1: t0 + dur };
}

// ---------- after a caught fly ball ----------
async function afterCatch(
  inp: PlayInput, tl: Timeline, d: Defender, c: { pos: FieldPos; t: number; pt: Sample; margin: number }, hitType: HitType,
  flight: FlightResult, foul: boolean, ftrack: Map<FieldPos, ActorTrack>,
  moveFielder: (pos: FieldPos, t0: number, t1: number, to: { x: number; z: number }, anim?: AnimName, endAnim?: AnimName) => void,
): Promise<PlayOutcome> {
  const { rng } = inp;
  void flight; void ftrack;
  let outs = 1;
  const outPlayers = [inp.batter.id];
  const runners: RunnerState[] = [];
  const bases: (string | null)[] = inp.runners.map((r) => r?.id ?? null);
  const runs: string[] = [];
  let tagThrow = false;
  let desc = `${POS_JP[c.pos]}${foul ? 'ファウルフライ' : hitType === 'PU' ? 'フライ' : hitType === 'LD' ? 'ライナー' : 'フライ'}`;
  // batter jogs toward first then returns to dugout
  const br: RunnerState = { player: inp.batter, start: 0, target: 1, out: true, outAt: 1, outT: c.t, leaveT: 0.3, path: [] };
  br.path = [
    { t: 0, x: -0.8, z: 0, anim: 'idle' },
    { t: 0.3, x: -0.8, z: 0, anim: 'run' },
    { t: Math.min(c.t, 3.8), x: Math.min(c.t, 3.8) * 4.5 / Math.SQRT2 * 0.9, z: -Math.min(c.t, 3.8) * 4.5 / Math.SQRT2 * 0.9, anim: 'run' },
    { t: c.t + 0.4, x: Math.min(c.t, 3.8) * 3.2 / Math.SQRT2, z: -Math.min(c.t, 3.8) * 3.2 / Math.SQRT2, anim: 'out' },
    { t: c.t + 3.5, x: -8, z: 4, anim: 'jog' },
  ];
  runners.push(br);
  const outsAfterCatch = inp.outs + 1;
  let sacFly = false;
  if (outsAfterCatch < 3) {
    // tag-up candidates: runner on 3B always considered; 2B -> 3B on deep fly
    const cand: RunnerState[] = [];
    for (let b = 3; b >= 1; b--) {
      const p = inp.runners[b - 1];
      if (!p) continue;
      const rs: RunnerState = { player: p, start: b, target: b, out: false, leaveT: c.t + 0.1, path: [] };
      runners.push(rs);
      if (b === 3 || (b === 2 && !inp.runners[2])) cand.push(rs);
    }
    const tspd = throwSpeed(d.player);
    const go: RunnerState[] = [];
    for (const rs of cand) {
      const tb = rs.start + 1;
      const tgt = basePoint(tb);
      const throwT = c.t + transfer(d.player) + dist2(c.pt, tgt) / tspd + (tb === 4 ? 0.12 : 0.1);
      const runT = arrival(rs, tb);
      const margin = throwT - runT;
      const aggr = inp.aggression ?? 0.5;
      const suggested = margin > 0.35 - aggr * 0.3 && !(tb === 3 && outsAfterCatch === 2 && margin < 0.8);
      let decide = suggested;
      if (inp.deciders?.advance && rs === cand[0]) {
        decide = await inp.deciders.advance({ t: c.t, kind: 'tagup', runners: cand.map((r) => ({ id: r.player.id, from: r.start, to: r.start + 1 })), suggested });
      } else if (inp.deciders?.advance) {
        decide = go.length > 0 && suggested;
      }
      if (decide) { rs.target = tb; go.push(rs); (rs as RunnerState & { margin?: number }).target = tb; (rs as unknown as { m: number }).m = margin; }
    }
    if (go.length) {
      // throw to lead tagging runner
      const lead = go[0];
      const tb = lead.start + 1;
      const tgt = basePoint(tb);
      const releaseT = c.t + transfer(d.player);
      const tp = throwPath(c.pt, tgt, releaseT, tspd);
      const err = rng.normal(0, 0.18 * (1.3 - d.player.bat.arm / 100));
      const arriveT = tp.t1 + Math.abs(err) + (tb === 4 ? 0.12 : 0.1);
      const runT = arrival(lead, tb);
      tl.ball = [...trimSamples(tl.ball.length ? tl.ball : [], c.t), ...tp.samples];
      tl.events.push({ t: releaseT, type: 'throw', base: tb });
      tagThrow = true;
      const coverPos: FieldPos = tb === 4 ? 'C' : tb === 3 ? '3B' : '2B';
      moveFielder(coverPos, 0.5, Math.max(1, releaseT), { x: tgt.x + (tb === 4 ? 0 : 0.5), z: tgt.z + 0.5 }, 'run', 'ready');
      if (runT < arriveT) {
        lead.target = tb;
        tl.events.push({ t: runT, type: 'safe', base: tb, text: tb === 4 ? 'タッチアップ成功！' : 'セーフ' });
        if (tb === 4) { runs.push(lead.player.id); sacFly = !foul || true; }
      } else {
        lead.out = true; lead.outAt = tb; lead.outT = arriveT;
        outs++;
        outPlayers.push(lead.player.id);
        tl.events.push({ t: arriveT, type: 'out', base: tb, text: 'タッチアウト！' });
      }
      for (const rs of go.slice(1)) {
        rs.target = rs.start + 1;
        if (rs.target === 4 && outs < 3) runs.push(rs.player.id);
      }
    }
    for (const rs of runners) if (rs !== br) buildRunPath(rs, { leadOff: 0 });
    for (const rs of runners) {
      if (rs === br) continue;
      bases[rs.start - 1] = null;
    }
    for (const rs of runners) {
      if (rs === br || rs.out) continue;
      if (rs.target <= 3) bases[rs.target - 1] = rs.player.id;
    }
    // runs scored on tag-up only count if not the 3rd out before crossing (time play)
  } else {
    for (let b = 1; b <= 3; b++) {
      const p = inp.runners[b - 1];
      if (!p) continue;
      // with 2 outs runners were running on contact; they stop
      const rs: RunnerState = { player: p, start: b, target: b, out: false, leaveT: 0.1, path: [] };
      const bp = basePoint(b);
      const np = basePoint(b + 1);
      const u = Math.min(0.8, (c.t * runSpeed(p)) / 27.43);
      rs.path = [
        { t: 0, x: bp.x, z: bp.z, anim: 'ready' },
        { t: 0.1, x: bp.x, z: bp.z, anim: 'run' },
        { t: c.t, x: bp.x + (np.x - bp.x) * u, z: bp.z + (np.z - bp.z) * u, anim: 'run' },
        { t: c.t + 1.2, x: bp.x + (np.x - bp.x) * u, z: bp.z + (np.z - bp.z) * u, anim: 'idle' },
        { t: c.t + 4, x: bp.x * 0.5 + (bp.x >= 0 ? 7 : -7), z: 5, anim: 'jog' },
      ];
      runners.push(rs);
    }
  }
  // Fielder throws the ball back to the infield if no tag throw
  if (!tagThrow) {
    const tp = throwPath(c.pt, { x: 0, z: -22 }, c.t + 1.0, 22);
    tl.ball = [...tl.ball, ...tp.samples];
    tl.events.push({ t: c.t + 1.0, type: 'throw' });
  }
  pushRunnerTracks(tl, runners);
  const totalOuts = inp.outs + outs;
  const validRuns = totalOuts >= 3 && outs > 1 ? runs.filter((id) => {
    const r = runners.find((x) => x.player.id === id);
    const outEv = tl.events.find((e) => e.type === 'out');
    return r && r.scoredT !== undefined && outEv && r.scoredT < outEv.t;
  }) : runs;
  if (sacFly && validRuns.length) desc = `${POS_JP[c.pos]}への犠牲フライ`;
  if (outs === 2) desc += '、ダブルプレー';
  tl.duration = Math.max(c.t + 2.5, ...tl.ball.map((s) => s.t + 0.6), ...runners.map((r) => (r.path.length ? r.path[r.path.length - 1].t * 0.6 : 0)));
  return {
    timeline: tl, outs, runs: validRuns, bases: totalOuts >= 3 ? [null, null, null] : bases,
    result: sacFly && validRuns.length ? 'sf' : outs === 2 ? 'dp' : 'out', hitType, fielder: c.pos, rbi: validRuns.length, earned: true,
    description: desc, caught: true, outPlayers,
  };
}

// ---------- ground balls / uncaught balls ----------
async function groundPhase(
  inp: PlayInput, tl: Timeline, flight: FlightResult, hitType: HitType, def: Map<FieldPos, Defender>,
  ftrack: Map<FieldPos, ActorTrack>,
  moveFielder: (pos: FieldPos, t0: number, t1: number, to: { x: number; z: number }, anim?: AnimName, endAnim?: AnimName) => void,
  fielderPosAt: (pos: FieldPos) => { x: number; z: number },
  errorFrom: FieldPos | undefined, minT: number, droppedBy: FieldPos | undefined,
): Promise<PlayOutcome> {
  const { rng } = inp;
  void ftrack;
  // Find the earliest fielder who can intercept the ball at a fieldable height.
  type Pick = { pos: FieldPos; t: number; pt: Sample; margin: number };
  let best: Pick | null = null;
  const samples = flight.samples;
  for (const d of inp.defense) {
    const sp = fielderSpeed(d.player);
    const re = (['LF', 'CF', 'RF'].includes(d.pos) ? 0.3 : 0.15) + (100 - d.player.bat.fielding) * 0.0015;
    const from = d.pos === droppedBy ? fielderPosAt(d.pos) : d.spot;
    for (const s of samples) {
      if (s.t < Math.max(minT, d.pos === 'C' ? 0.6 : 0.2)) continue;
      if (s.y > 1.4) continue;
      // reach a little further laterally for infielders (they dive / backhand)
      const reach = ['LF', 'CF', 'RF'].includes(d.pos) ? 1.0 : 0.6 + d.player.bat.fielding * 0.005 + (has(d.player, 'goldGlove') ? 0.3 : 0);
      const dd = Math.max(0, dist2(from, s) - reach);
      const need = re + (dd > 0.5 ? 0.5 : 0) + dd / sp;
      if (need <= s.t) {
        if (!best || s.t < best.t) best = { pos: d.pos, t: s.t, pt: s, margin: s.t - need };
        break;
      }
    }
  }
  if (!best) {
    // ball stopped somewhere: nearest fielder runs to it
    const last = samples[samples.length - 1];
    let bd = Infinity;
    for (const d of inp.defense) {
      const tt = 0.3 + dist2(d.spot, last) / fielderSpeed(d.player);
      const t = Math.max(tt, last.t);
      if (t < bd) { bd = t; best = { pos: d.pos, t, pt: last, margin: 0 }; }
    }
  }
  const pick = best!;
  const fd = def.get(pick.pos)!;
  const isInfielder = ['P', 'C', '1B', '2B', '3B', 'SS'].includes(pick.pos);
  // bobble / fielding error
  const difficulty = pick.margin < 0.15 ? 1.8 : 1;
  const hardHit = inp.contact.ev > 150 ? 1.3 : 1;
  const errP = (0.018 - fd.player.bat.fielding * 0.00012 - (has(fd.player, 'goldGlove') ? 0.005 : 0)) * difficulty * hardHit * (isInfielder ? 1 : 0.6);
  let fieldErr = errorFrom ? true : rng.chance(Math.max(0.002, errP));
  if (errorFrom) fieldErr = true;
  let tf = pick.t + (fieldErr ? 0.9 : 0);
  // Dive animation for tough infield plays
  const anim: AnimName = pick.margin < 0.12 && isInfielder && hitType !== 'BU' ? 'dive' : 'field';
  const reT = ['LF', 'CF', 'RF'].includes(pick.pos) ? 0.3 : 0.15;
  moveFielder(pick.pos, reT, pick.t, pick.pt, 'run', anim);
  if (anim === 'dive') tf += 0.35; // get up
  tl.ball = trimSamples(flight.samples, pick.t);
  if (flight.landing) tl.landing = { x: flight.landing.x, z: flight.landing.z, t: flight.landing.t };
  if (fieldErr && !errorFrom) tl.events.push({ t: pick.t, type: 'error', text: 'ファンブル！' });
  tl.events.push({ t: tf, type: 'field', playerId: fd.player.id });
  if (flight.hitFence) tl.events.push({ t: flight.fenceT ?? 2, type: 'wall' });

  // ---- runners ----
  const outs0 = inp.outs;
  const forced = [true, !!inp.runners[0], !!inp.runners[0] && !!inp.runners[1], !!inp.runners[0] && !!inp.runners[1] && !!inp.runners[2]];
  // forced[k] = runner starting at base k (0 = batter) is forced
  const isAir = hitType !== 'GB' && hitType !== 'BU';
  const runners: RunnerState[] = [];
  const batterLeave = hitType === 'BU' ? 0.15 : 0.32;
  runners.push({ player: inp.batter, start: 0, target: 1, out: false, leaveT: batterLeave, path: [] });
  for (let b = 1; b <= 3; b++) {
    const p = inp.runners[b - 1];
    if (!p) continue;
    // on air balls (<2 outs) non-forced runners wait to see if it's caught: they leave when it lands/fielded
    let leave = 0.1;
    if (isAir && outs0 < 2) leave = Math.min(flight.landing?.t ?? pick.t, pick.t) * 0.8 + 0.1;
    if (inp.runnersGoing) leave = -0.9; // stealing head start
    runners.push({ player: p, start: b, target: b, out: false, leaveT: leave, path: [] });
  }
  const leadFirst = [...runners].sort((a, b) => b.start - a.start);

  const tspd = throwSpeed(fd.player);
  const releaseT = tf + transfer(fd.player) + (isInfielder ? 0 : 0.35);
  const throwArrive = (b: number) => {
    const bp = basePoint(b);
    const d = dist2(pick.pt, bp);
    // relay on long throws
    const relay = d > 65 ? 0.5 : 0;
    // fielder can just step on the bag if he's on it
    if (d < 3) return tf + d / fielderSpeed(fd.player) + 0.05;
    return releaseT + relay + d / (d > 65 ? tspd * 0.8 : d > 45 ? tspd * 0.88 : tspd) + (b === 4 ? 0.12 : 0.05);
  };

  // decide runner targets
  const aggr = inp.aggression ?? 0.5;
  const outfieldHit = !isInfielder;
  let humanExtra: boolean | null = null;
  if (inp.deciders?.advance && outfieldHit) {
    const opts = leadFirst.map((r) => ({ id: r.player.id, from: r.start, to: r.start + 1 }));
    humanExtra = await inp.deciders.advance({ t: Math.max(0.3, pick.t - 0.6), kind: 'extra', runners: opts, suggested: true });
  }
  let capAbove = 5;
  for (const r of leadFirst) {
    const minBase = forced[r.start] ? r.start + 1 : r.start;
    let tgt = minBase;
    if (outfieldHit || fieldErr) {
      for (let b = Math.max(minBase, r.start + 1); b <= 4; b++) {
        const margin = throwArrive(b) - arrival(r, b) + rng.normal(0, 0.18);
        const need = humanExtra === false ? 0.9 : humanExtra === true ? 0.0 : 0.45 - aggr * 0.35;
        if (margin > need || (fieldErr && b === r.start + 1)) tgt = b; else break;
      }
      if (r.start === 0 && tgt < 1) tgt = 1;
    } else {
      // infield ground ball: non-forced runners advance on throws to 1B if ball hit behind them
      if (!forced[r.start] && r.start > 0) {
        const behind = r.start === 2 && pick.pos !== '3B' && pick.pos !== 'SS' && pick.pos !== 'P';
        const fromThird = r.start === 3 && outs0 < 2 && ['2B', 'SS', '1B'].includes(pick.pos) && inp.contact.ev < 140;
        if (behind || fromThird || outs0 === 2) tgt = r.start + 1;
      }
      if (r.start === 0) tgt = 1;
    }
    tgt = Math.min(tgt, capAbove - 1 < 4 ? capAbove - 1 : 4);
    tgt = Math.max(tgt, minBase);
    r.target = tgt;
    capAbove = tgt === 4 ? 5 : tgt;
  }
  // fix ordering from trailing to lead (forced lower bounds)
  const trailFirst = [...leadFirst].reverse();
  for (let i = 1; i < trailFirst.length; i++) {
    const prev = trailFirst[i - 1];
    const cur = trailFirst[i];
    if (cur.target <= prev.target && prev.target < 4) cur.target = Math.min(4, prev.target + 1);
  }

  // ---- defensive throw decision ----
  let outs = 0;
  const outPlayers: string[] = [];
  const events: PlayEvent[] = [];
  let throwErr = false;
  let errorBy: FieldPos | undefined = fieldErr ? pick.pos : undefined;
  const candidates: { r: RunnerState; base: number; margin: number; force: boolean }[] = [];
  for (const r of leadFirst) {
    // the base where an out could be made: runner's target base
    const b = r.target;
    if (b === r.start) continue;
    const force = forced[r.start] && b === r.start + 1;
    const tagPen = force ? 0 : 0.18;
    const margin = arrival(r, b) - (throwArrive(b) + tagPen); // >0 => out
    candidates.push({ r, base: b, margin, force });
  }
  // CPU choice: prefer preventing a run, then lead force, then sure out at first
  let choice: { r: RunnerState; base: number; margin: number; force: boolean } | undefined;
  const sure = candidates.filter((c) => c.margin > 0.12);
  if (sure.length) {
    const home = sure.find((c) => c.base === 4);
    const twoOuts = outs0 === 2;
    if (home && (outs0 < 2 || !sure.some((c) => c.force))) choice = home;
    else if (twoOuts) choice = sure.reduce((a, b) => (b.margin > a.margin ? b : a));
    else choice = sure.sort((a, b) => b.base - a.base)[0];
    // prefer a lead force that sets up a double play
    const leadForce = sure.filter((c) => c.force && c.base >= 2).sort((a, b) => b.base - a.base)[0];
    if (!home && leadForce && outs0 < 2) choice = leadForce;
  } else if (candidates.length) {
    // close plays: throw where it's closest
    const best2 = candidates.reduce((a, b) => (b.margin > a.margin ? b : a));
    if (best2.margin > -0.35) choice = best2;
  }
  // Human throw selection
  if (inp.deciders?.throwTarget && !fieldErr) {
    const options = Array.from(new Set(candidates.map((c) => c.base))).sort();
    const sel = await inp.deciders.throwTarget({ t: tf, fielder: pick.pos, options: options.length ? options : [1], suggested: choice?.base ?? (options[0] ?? 1) });
    if (sel === -1) choice = undefined;
    else {
      const c = candidates.find((x) => x.base === sel);
      if (c) choice = c;
      else if (sel >= 1 && sel <= 4) {
        // throwing to an empty base: no play, ball returns to the infield
        choice = undefined;
        const bp = basePoint(sel);
        const tp = throwPath(pick.pt, bp, releaseT, tspd);
        tl.ball.push(...tp.samples);
        events.push({ t: releaseT, type: 'throw', base: sel });
      }
    }
  }

  let ballAt = { x: pick.pt.x, z: pick.pt.z };
  const coverFor = (b: number): FieldPos => {
    if (b === 4) return 'C';
    if (b === 3) return '3B';
    if (b === 2) return ['2B', '1B', 'RF'].includes(pick.pos) ? 'SS' : '2B';
    return pick.pos === '1B' ? (pick.pos === '1B' ? 'P' : '1B') : '1B';
  };
  const doThrow = (c: { r: RunnerState; base: number; force: boolean }, from: { x: number; z: number }, t0: number, thrower: Player): number => {
    const bp = basePoint(c.base);
    const cover = coverFor(c.base);
    const d = dist2(from, bp);
    let arrive: number;
    if (d < 3) {
      arrive = t0 + d / fielderSpeed(thrower);
      moveFielder(pick.pos, tf, arrive, bp, 'run', 'cover');
    } else {
      const sp = throwSpeed(thrower) * (d > 65 ? 0.8 : d > 45 ? 0.88 : 1);
      // throwing error chance
      const tErrP = 0.008 * (1 + d / 45) * (1.5 - thrower.bat.arm / 100) * (has(thrower, 'laserArm') ? 0.5 : 1);
      const accErr = Math.abs(rng.normal(0, 0.12 * (1.4 - thrower.bat.fielding / 100)));
      const tp = throwPath(from, bp, t0 + (d > 65 ? 0.5 : 0), sp);
      tl.ball.push(...tp.samples);
      events.push({ t: t0, type: 'throw', base: c.base });
      arrive = tp.t1 + accErr + (c.force ? 0.05 : 0.2);
      if (cover !== pick.pos) moveFielder(cover, 0.4, Math.max(0.8, tp.t1 - 0.3), { x: bp.x + 0.6, z: bp.z + 0.4 }, 'run', 'cover');
      if (rng.chance(tErrP)) {
        throwErr = true;
        errorBy = errorBy ?? (pick.pos);
        events.push({ t: tp.t1, type: 'error', text: '悪送球！' });
        // ball gets away
        const away = { x: bp.x + (bp.x - from.x) * 0.25, z: bp.z + (bp.z - from.z) * 0.25 };
        const ap = throwPath(bp, away, tp.t1, 12, 0.5);
        tl.ball.push(...ap.samples);
        return Infinity;
      }
    }
    return arrive;
  };

  if (choice) {
    const arriveT = doThrow(choice, ballAt, releaseT, fd.player);
    const runT = arrival(choice.r, choice.base);
    if (arriveT < runT && Number.isFinite(arriveT)) {
      choice.r.out = true; choice.r.outAt = choice.base; choice.r.outT = arriveT;
      outs++;
      outPlayers.push(choice.r.player.id);
      events.push({ t: arriveT, type: 'out', base: choice.base, text: 'アウト！' });
      ballAt = basePoint(choice.base);
      // double play: relay to first
      const batterR = runners[0];
      if (choice.r !== batterR && !batterR.out && outs0 + outs < 3 && batterR.target === 1 && isInfielder && choice.force) {
        const pivotP = def.get(coverFor(choice.base))!.player;
        const relayT = arriveT + 0.7 + (100 - pivotP.bat.fielding) * 0.004;
        const t1 = doThrow({ r: batterR, base: 1, force: true }, ballAt, relayT, pivotP);
        const bt = arrival(batterR, 1);
        if (t1 < bt && Number.isFinite(t1)) {
          batterR.out = true; batterR.outAt = 1; batterR.outT = t1;
          outs++;
          outPlayers.push(batterR.player.id);
          events.push({ t: t1, type: 'out', base: 1, text: 'ダブルプレー！' });
        } else if (Number.isFinite(t1)) {
          events.push({ t: bt, type: 'safe', base: 1, text: 'セーフ' });
        }
      }
    } else if (Number.isFinite(arriveT)) {
      events.push({ t: runT, type: 'safe', base: choice.base, text: 'セーフ！' });
    }
  } else if (!inp.deciders?.throwTarget || fieldErr) {
    // return ball to infield
    const tp = throwPath(pick.pt, { x: 0, z: -20 }, releaseT, 20);
    tl.ball.push(...tp.samples);
  }
  if (throwErr) {
    // every safe runner advances one more base on the overthrow
    for (const r of leadFirst) {
      if (r.out) continue;
      r.target = Math.min(4, r.target + 1);
    }
    // keep order
    let cap = 5;
    for (const r of leadFirst) {
      if (r.out) continue;
      if (r.target >= cap && r.target < 4) r.target = cap - 1;
      cap = r.target === 4 ? 5 : r.target;
    }
  }
  tl.events.push(...events);

  // ---- build paths, bases, runs ----
  const totalOuts = outs0 + outs;
  const forceOrBatterThird = totalOuts >= 3 && runners.some((r) => r.out && (r.start === 0 || forced[r.start]) && r.outT !== undefined);
  const lastOutT = Math.max(0, ...runners.filter((r) => r.out).map((r) => r.outT ?? 0));
  const runs: string[] = [];
  for (const r of runners) {
    buildRunPath(r, { standing: r.leaveT >= 0, slideAtEnd: true });
  }
  for (const r of leadFirst) {
    if (r.out || r.target !== 4) continue;
    if (totalOuts >= 3) {
      if (forceOrBatterThird) continue;
      if ((r.scoredT ?? 99) > lastOutT) continue;
    }
    runs.push(r.player.id);
  }
  const bases: (string | null)[] = [null, null, null];
  if (totalOuts < 3) for (const r of runners) if (!r.out && r.target >= 1 && r.target <= 3) bases[r.target - 1] = r.player.id;
  pushRunnerTracks(tl, runners);

  // fielders not involved drift toward the ball / back up
  for (const pos of ['LF', 'CF', 'RF'] as FieldPos[]) {
    if (pos === pick.pos) continue;
    const s = def.get(pos)!.spot;
    moveFielder(pos, 0.4, 2.5, { x: s.x + (pick.pt.x - s.x) * 0.3, z: s.z + (pick.pt.z - s.z) * 0.3 }, 'jog', 'ready');
  }

  // ---- classify result for the batter ----
  const batterR = runners[0];
  let result: BatterResult;
  let desc: string;
  const fname = POS_JP[pick.pos];
  const reachedOnError = !!errorBy && !batterR.out;
  const otherOut = outPlayers.some((id) => id !== batterR.player.id);
  if (batterR.out) {
    if (outs >= 2) { result = 'dp'; desc = `${fname}ゴロ、ダブルプレー`; }
    else if (hitType === 'BU' && runs.length + leadFirst.filter((r) => r.start > 0 && r.target > r.start && !r.out).length > 0) { result = 'sac'; desc = '送りバント成功'; }
    else { result = 'out'; desc = `${fname}${isAir ? 'への打球' : 'ゴロ'}`; }
  } else if (reachedOnError) {
    result = 'error'; desc = `${fname}の${throwErr ? '悪送球' : 'エラー'}で出塁`;
  } else if (otherOut) {
    result = 'fc'; desc = outs >= 2 ? `${fname}ゴロ、ダブルプレー` : `${fname}ゴロ、フィールダースチョイス`;
    if (outs >= 2) result = 'dp';
  } else if (choice && !outfieldHit && candidates.length && hitType === 'BU' && batterR.target === 1 && !otherOut && choice.r !== batterR) {
    result = 'fc'; desc = 'フィルダースチョイス';
  } else {
    const t = batterR.target;
    if (t >= 4) { result = 'hr'; desc = 'ランニングホームラン！'; }
    else if (t === 3) { result = 'triple'; desc = `${outfieldDir(pick.pt)}へのスリーベースヒット！`; }
    else if (t === 2) { result = 'double'; desc = `${outfieldDir(pick.pt)}へのツーベースヒット！`; }
    else { result = 'single'; desc = isInfielder ? (hitType === 'BU' ? 'セーフティバント成功！' : '内野安打！') : `${outfieldDir(pick.pt)}ヒット！`; }
  }
  const rbi = result === 'error' || result === 'dp' ? (result === 'dp' ? 0 : runs.filter((id) => inp.runners[2]?.id === id).length) : runs.length;
  const end = Math.max(
    tf + 2,
    ...tl.ball.map((s) => s.t + 0.5),
    ...runners.map((r) => (r.path.length ? Math.min(r.path[r.path.length - 1].t, (r.scoredT ?? r.outT ?? r.path[r.path.length - 1].t) + 0.8) : 0)),
  );
  tl.duration = Math.min(end, 16);
  return {
    timeline: tl, outs, runs, bases, result, hitType, fielder: pick.pos, errorBy, rbi, earned: !errorBy,
    description: desc, caught: false, outPlayers,
  };
}

function outfieldDir(p: { x: number; z: number }): string {
  const a = sprayAngle(p) * 180 / Math.PI;
  const d = horizDist(p);
  if (d < 40) return a < -15 ? '三遊間' : a > 15 ? '一二塁間' : 'センター前';
  if (a < -28) return 'レフト線';
  if (a < -12) return 'レフト';
  if (a < -4) return '左中間';
  if (a <= 4) return 'センター';
  if (a <= 12) return '右中間';
  if (a <= 28) return 'ライト';
  return 'ライト線';
}

/** Defensive alignment: shifts slightly by batter handedness and situation. */
export function defensiveSpots(batterSide: 'L' | 'R', runnersOn: boolean[], outs: number, buntExpected: boolean, power: number): Record<FieldPos, Vec3> {
  const s: Record<string, Vec3> = {};
  const shift = batterSide === 'L' ? 1 : -1;
  for (const [k, v] of Object.entries(DEFAULT_SPOTS)) s[k] = { ...v };
  const depth = 1 + (power - 50) * 0.004;
  for (const k of ['LF', 'CF', 'RF']) { s[k].x = s[k].x * depth + shift * 4; s[k].z *= depth; }
  for (const k of ['2B', 'SS']) s[k].x += shift * 1.5;
  if (runnersOn[0] && outs < 2) { s['2B'].z += 2.5; s.SS.z += 2.5; s['1B'] = { x: 19.5, y: 0, z: -18.6 }; }
  if (runnersOn[2] && outs < 2 && !buntExpected) { s['3B'].z += 2; s['1B'].z += 1.5; }
  if (buntExpected) { s['3B'].z += 6; s['1B'].z += 5; }
  return s as Record<FieldPos, Vec3>;
}
