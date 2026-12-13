// Drives a match pitch by pitch. Human/CPU/manager control is pluggable; the renderer
// is a "presenter" that animates each step. The same engine powers headless simulation.
import {
  type OffenseTactic, type PitchChoice, type PitchResult, cpuIntentionalWalk, cpuOffenseTactic, cpuPinchHit, cpuPinchRun,
  cpuPitchChoice, cpuPitcherChange, cpuStealDecision, cpuSwing, executePitch, judgePitch, stealTimes,
} from './ai';
import type { SwingInput } from './batting';
import { Match, type MatchState, type Side } from './match';
import { type PlayDeciders, type PlayOutcome, resolvePlay } from './play';
import type { PitchTrajectory } from './physics';
import { inZone } from './physics';
import type { Difficulty } from './types';
import { envOf } from './weather';

export interface HumanOffenseInput extends OffenseTactic { steal?: number | null }
export interface HumanDefenseInput { ibb?: boolean; pickoff?: number | null }

export interface Presenter {
  /** before each pitch: lets the UI collect human decisions. */
  offense?(m: Match): Promise<HumanOffenseInput>;
  defense?(m: Match): Promise<HumanDefenseInput>;
  choosePitch?(m: Match): Promise<PitchChoice>;
  /** Animate windup + pitch flight. If humanBatting, collect & return the human swing. */
  pitch(m: Match, traj: PitchTrajectory, cpuSwing: SwingInput | null, humanBatting: boolean, info: { steal: number | null }): Promise<SwingInput | null>;
  pitchResult(m: Match, r: PitchResult, traj: PitchTrajectory, extra: { stealResult?: { from: number; safe: boolean }; text: string }): Promise<void>;
  play(m: Match, o: PlayOutcome): Promise<void>;
  pickoff?(m: Match, base: number, out: boolean): Promise<void>;
  halfEnd?(m: Match): Promise<void>;
  deciders?(m: Match): PlayDeciders | undefined;
  note?(m: Match, text: string): Promise<void>;
}

export const HeadlessPresenter: Presenter = {
  async pitch(_m, _t, cpu) { return cpu; },
  async pitchResult() {},
  async play() {},
};

export function humanBatting(m: Match): boolean {
  const s = m.s;
  if (s.settings.autoBat) return false;
  if (m.off.control === 'human') return true;
  return !!s.settings.careerPlayerId && m.batterId === s.settings.careerPlayerId;
}
export function humanPitching(m: Match): boolean {
  const s = m.s;
  if (s.settings.autoPitch) return false;
  if (m.def.control === 'human') return true;
  return !!s.settings.careerPlayerId && m.def.pitcherId === s.settings.careerPlayerId;
}
export function humanManagerOff(m: Match): boolean { return m.off.control === 'manager' || m.off.control === 'human'; }
export function humanManagerDef(m: Match): boolean { return m.def.control === 'manager' || m.def.control === 'human'; }

function diffFor(m: Match, side: Side): Difficulty {
  // CPU opponents of a human use the chosen difficulty; the human team's own AI is neutral.
  const tg = m.s[side];
  const other = m.s[side === 'away' ? 'home' : 'away'];
  if (tg.control === 'cpu' && other.control !== 'cpu') return m.s.settings.difficulty;
  if (tg.control === 'cpu' && m.s.settings.careerPlayerId) return m.s.settings.difficulty;
  return 3;
}

/** Chance per pitch with runners on that the pitcher commits a balk. */
export function balkRate(m: Match): number {
  const control = m.pitcher.pit?.control ?? 50;
  return Math.min(0.002, Math.max(0.0002, 0.0004 + (60 - control) * 0.00002));
}

/**
 * Uncaught third strike. Pitches in the dirt (or ones that already got away) are often not held
 * cleanly; the batter then races the catcher's throw to first.
 */
export function droppedThird(m: Match, c: { x: number; y: number }, wild: boolean, rng: Match['rng']): { dropped: boolean; safe: boolean } {
  const catcherId = Object.entries(m.def.pos).find(([id, pos]) => pos === 'C' && m.isActive(m.def, id))?.[0];
  const catching = catcherId ? m.p(catcherId).bat.catching : 50;
  const inDirt = c.y <= 0.18;
  const pDrop = wild ? 1 : inDirt ? Math.max(0.08, 0.5 - catching * 0.004) : 0.004;
  if (!rng.chance(pDrop)) return { dropped: false, safe: false };
  const speed = m.batter.bat.speed;
  const arm = catcherId ? m.p(catcherId).bat.arm : 50;
  const pSafe = (wild ? 0.6 : 0.12) + (speed - 50) * 0.006 - (arm - 50) * 0.003;
  return { dropped: true, safe: rng.chance(Math.min(0.95, Math.max(0.03, pSafe))) };
}

export interface StepResult { halfEnded: boolean; over: boolean; text: string }

/** Plays exactly one pitch (or a pre-pitch event like a pickoff / intentional walk). */
export async function playStep(m: Match, pr: Presenter): Promise<StepResult> {
  const s = m.s;
  if (s.over) return { halfEnded: false, over: true, text: '' };
  const offDiff = diffFor(m, m.offSide);
  const defDiff = diffFor(m, m.defSide);
  const rng = m.rng;
  let text = '';

  // --- CPU manager moves at the start of an at-bat ---
  if (s.balls === 0 && s.strikes === 0) {
    if (!humanManagerDef(m) || (m.def.control === 'cpu')) {
      const ch = m.def.control === 'cpu' ? cpuPitcherChange(m) : null;
      if (ch) m.changePitcher(ch);
    }
    if (m.off.control === 'cpu') {
      const ph = cpuPinchHit(m);
      if (ph) m.pinchHit(ph);
      const pr2 = cpuPinchRun(m);
      if (pr2) m.pinchRun(pr2.base, pr2.id);
    }
  }

  // --- defense pre-pitch ---
  let ibb = false;
  let pickoff: number | null = null;
  if (m.def.control === 'cpu') {
    ibb = cpuIntentionalWalk(m);
    if (!ibb && s.bases[0] && !s.bases[1] && rng.chance(0.06)) pickoff = 1;
  } else if (pr.defense) {
    const d = await pr.defense(m);
    ibb = !!d.ibb;
    pickoff = d.pickoff ?? null;
  }
  if (ibb) {
    m.intentionalWalk();
    m.addLog('申告敬遠');
    m.sync();
    const he = m.checkHalfEnd();
    return { halfEnded: he, over: s.over, text: '申告敬遠' };
  }
  if (pickoff && s.bases[pickoff - 1]) {
    const runner = m.p(s.bases[pickoff - 1]!);
    const lead = runner.bat.speed > 70 ? 0.035 : 0.015;
    const out = rng.chance(lead);
    m.applyPickoff(pickoff, out);
    if (pr.pickoff) await pr.pickoff(m, pickoff, out);
    m.sync();
    const he = m.checkHalfEnd();
    return { halfEnded: he, over: s.over, text: out ? '牽制アウト' : '牽制' };
  }

  // --- balk (rare; more likely for pitchers with poor control) ---
  if (s.bases.some(Boolean) && rng.chance(balkRate(m))) {
    m.balk();
    if (pr.note) await pr.note(m, 'ボーク！ 走者は1つずつ進塁');
    m.sync();
    const he = m.checkHalfEnd();
    return { halfEnded: he, over: s.over, text: 'ボーク' };
  }

  // --- offense pre-pitch ---
  let tactic: HumanOffenseInput = { kind: 'normal' };
  if (m.off.control === 'cpu' && !humanBatting(m)) {
    tactic = cpuOffenseTactic(m, rng, offDiff);
    const st = cpuStealDecision(m, rng, offDiff);
    if (st) tactic.steal = st;
  } else if (pr.offense && (humanManagerOff(m) || humanBatting(m))) {
    tactic = await pr.offense(m);
  }
  if (tactic.kind === 'hitrun' && s.bases[0] && !s.bases[1]) tactic.steal = 1;
  const steal = tactic.steal && s.bases[tactic.steal - 1] && !s.bases[tactic.steal] ? tactic.steal : null;

  // --- pitch ---
  let choice: PitchChoice;
  if (humanPitching(m) && pr.choosePitch) choice = await pr.choosePitch(m);
  else choice = cpuPitchChoice(m, rng, defDiff);
  const { traj } = executePitch(m, choice, rng);
  m.countPitch();

  // --- swing ---
  const hb = humanBatting(m);
  let cpuIn: SwingInput | null = null;
  if (!hb) cpuIn = cpuSwing(m, traj, rng, offDiff, tactic);
  const swing = await pr.pitch(m, traj, cpuIn, hb, { steal });
  if (hb && m.def.control !== 'human') {
    s.humanSwingLog.push({ x: traj.cross.x, y: traj.cross.y, swung: !!swing, inZone: inZone(traj.cross) });
    if (s.humanSwingLog.length > 120) s.humanSwingLog.shift();
  }
  const res = judgePitch(m, traj, swing, rng);
  if (humanPitching(m)) {
    s.humanPitchLog.push({ x: traj.cross.x, y: traj.cross.y, type: traj.type, swung: !!swing, contact: res.call === 'inplay' || res.call === 'foul' });
    if (s.humanPitchLog.length > 120) s.humanPitchLog.shift();
  }

  // --- steal resolution (if ball not put in play / fouled) ---
  let stealResult: { from: number; safe: boolean } | undefined;
  const stealCounts = steal && res.call !== 'inplay' && res.call !== 'foul' && res.call !== 'buntfoul' && res.call !== 'hbp';
  const isK = (res.call === 'called' || res.call === 'swinging') && s.strikes === 2;
  const isBB = res.call === 'ball' && s.balls === 3;

  // apply call
  switch (res.call) {
    case 'ball': {
      const r = m.ball();
      text = r === 'walk' ? 'フォアボール' : 'ボール';
      break;
    }
    case 'called':
    case 'swinging': {
      let drop: { safe: boolean } | undefined;
      if (isK && m.canRunOnDroppedThird()) {
        const d = droppedThird(m, traj.cross, !!res.wild, rng);
        if (d.dropped) drop = { safe: d.safe };
      }
      const r = m.strike(res.call, drop);
      const kText = res.call === 'called' ? '見逃し三振' : '空振り三振';
      text = r === 'droppedthird' ? `${kText}…振り逃げ！` : r === 'strikeout' ? (drop ? `${kText}（振り逃げ失敗）` : kText) : 'ストライク';
      break;
    }
    case 'foul':
      m.strike('foul');
      text = 'ファウル';
      break;
    case 'buntfoul': {
      const r = m.strike(s.strikes === 2 ? 'buntfoul' : 'foul');
      text = r === 'strikeout' ? 'スリーバント失敗' : 'ファウル';
      break;
    }
    case 'hbp':
      m.hbp();
      text = 'デッドボール';
      break;
    case 'inplay':
      break;
  }

  if (stealCounts && steal && !isBB) {
    // runner may have been removed by the strikeout ending the inning
    const runnerId = s.bases[steal - 1];
    if (runnerId && s.outs < 3) {
      const t = stealTimes(m, steal, traj.crossT, rng);
      const safe = t.runner < t.defense;
      m.applySteal(runnerId, steal, safe);
      stealResult = { from: steal, safe };
      text += safe ? '　盗塁成功！' : '　盗塁失敗';
    }
  } else if (res.wild && res.call !== 'inplay' && s.outs < 3 && !isK) {
    const pb = rng.chance(0.4);
    m.advanceAll(pb ? '捕逸で進塁' : '暴投で進塁');
    text += pb ? '　パスボール！' : '　ワイルドピッチ！';
  }

  if (res.call !== 'inplay') {
    await pr.pitchResult(m, res, traj, { stealResult, text });
    m.sync();
    const he = m.checkHalfEnd();
    if (he && pr.halfEnd) await pr.halfEnd(m);
    return { halfEnded: he, over: s.over, text };
  }

  // --- ball in play ---
  await pr.pitchResult(m, res, traj, { text: '' });
  const humanDefManual = pr.deciders?.(m);
  const outcome = await resolvePlay({
    contact: res.contact!,
    defense: m.defense(tactic.kind === 'bunt'),
    batter: m.batter,
    runners: s.bases.map((id) => (id ? m.p(id) : null)),
    outs: s.outs,
    stadium: m.stadium,
    rng,
    bunt: swing?.mode === 'bunt',
    runnersGoing: !!steal,
    deciders: humanDefManual,
    aggression: 0.5,
    env: envOf(s.settings),
  });
  await pr.play(m, outcome);
  m.applyPlay(outcome);
  text = outcome.description;
  m.sync();
  const he = m.checkHalfEnd();
  if (he && pr.halfEnd) await pr.halfEnd(m);
  return { halfEnded: he, over: s.over, text };
}

/** Simulate a whole match headlessly with CPU on both sides. */
export async function simulateMatch(state: MatchState, maxSteps = 4000): Promise<MatchState> {
  const m = new Match(state);
  let n = 0;
  while (!m.s.over && n < maxSteps) {
    await playStep(m, HeadlessPresenter);
    n++;
  }
  if (!m.s.over) m.finish(m.s.score.home > m.s.score.away ? 'home' : m.s.score.away > m.s.score.home ? 'away' : 'tie', false);
  return m.s;
}
