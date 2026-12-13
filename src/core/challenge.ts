// Challenge mode (チャレンジ): start a game from a fixed late-inning situation and win it.
// The user's team plays a strong CPU opponent; there is no hidden help for either side.
import { createMatch, type MatchSettings, type MatchState, type Side } from './match';
import type { Player, Team } from './types';

export interface ChallengeDef {
  id: string;
  name: string;
  desc: string;
  /** user team is home (bats in the bottom half) or away */
  userHome: boolean;
  inning: number;
  half: 'top' | 'bottom';
  /** score from the user's point of view: [user, opponent] */
  score: [number, number];
  outs: number;
  /** runners on [1B, 2B, 3B] */
  bases: [boolean, boolean, boolean];
  difficulty: MatchSettings['difficulty'];
}

export const CHALLENGES: ChallengeDef[] = [
  { id: 'walkoff', name: 'サヨナラのチャンス', desc: '9回裏2死満塁、2点ビハインド。一打逆転なるか。', userHome: true, inning: 9, half: 'bottom', score: [3, 5], outs: 2, bases: [true, true, true], difficulty: 3 },
  { id: 'comeback', name: '最終回の大逆転', desc: '9回裏無死一塁、3点ビハインドからの逆転勝利。', userHome: true, inning: 9, half: 'bottom', score: [1, 4], outs: 0, bases: [true, false, false], difficulty: 3 },
  { id: 'closer', name: '守護神の意地', desc: '9回表1点リード、無死二・三塁。リードを守り切れ。', userHome: true, inning: 9, half: 'top', score: [2, 1], outs: 0, bases: [false, true, true], difficulty: 3 },
  { id: 'tiebreak', name: '延長戦の攻防', desc: '延長10回表、同点・無死二塁から。攻撃と守備の両方で勝ち切れ。', userHome: false, inning: 10, half: 'top', score: [2, 2], outs: 0, bases: [false, true, false], difficulty: 4 },
  { id: 'relief', name: 'ロングリリーフ', desc: '7回表から2点リードを守って逃げ切る（3イニング）。', userHome: true, inning: 7, half: 'top', score: [3, 1], outs: 0, bases: [false, false, false], difficulty: 4 },
];

export function setupChallenge(def: ChallengeDef, user: Team, opp: Team, players: Record<string, Player>, stadium: number, seed?: number): MatchState {
  const away = def.userHome ? opp : user;
  const home = def.userHome ? user : opp;
  const st = createMatch({
    away, home, players,
    settings: { innings: 9, dh: true, stadium, time: 'night', difficulty: def.difficulty, extraLimit: 12, mode: 'exhibition' },
    awayControl: def.userHome ? 'cpu' : 'human', homeControl: def.userHome ? 'human' : 'cpu', seed,
  });
  const userSide: Side = def.userHome ? 'home' : 'away';
  const oppSide: Side = def.userHome ? 'away' : 'home';
  st.inning = def.inning;
  st.half = def.half;
  st.outs = def.outs;
  st.score = { away: 0, home: 0 };
  st.score[userSide] = def.score[0];
  st.score[oppSide] = def.score[1];
  // line score: earlier innings, all runs shown in the 1st inning
  const awayInnings = def.inning;
  const homeInnings = def.half === 'bottom' ? def.inning : def.inning - 1;
  st.away.line = Array.from({ length: awayInnings }, (_, i) => (i === 0 ? st.score.away : 0));
  st.home.line = Array.from({ length: homeInnings }, (_, i) => (i === 0 ? st.score.home : 0));
  // runners come from the batting order just before the current batter
  const off = st[def.half === 'top' ? 'away' : 'home'];
  const def_ = st[def.half === 'top' ? 'home' : 'away'];
  off.idx = 3; // cleanup hitter at the plate
  const prev = [off.order[2], off.order[1], off.order[0]];
  let k = 0;
  st.bases = def.bases.map((on) => (on ? prev[k++] : null)) as (string | null)[];
  for (const id of st.bases) if (id) st.resp[id] = def_.pitcherId;
  // no pitcher has a decision yet in this scenario
  st.record = { leader: st.score.away === st.score.home ? null : st.score.away > st.score.home ? 'away' : 'home', potW: { away: undefined, home: undefined }, potL: { away: undefined, home: undefined } };
  st.log = [{ inning: def.inning, half: def.half, text: `チャレンジ「${def.name}」開始` }];
  return st;
}

export function cleared(s: MatchState, userSide: Side): boolean {
  return s.over && s.winner === userSide;
}

export interface ChallengeRecord { tries: number; clears: number; firstClearAt: number }

export function sanitizeChallengeRecords(v: unknown): Record<string, ChallengeRecord> {
  const out: Record<string, ChallengeRecord> = {};
  if (!v || typeof v !== 'object') return out;
  for (const c of CHALLENGES) {
    const r = (v as Record<string, unknown>)[c.id] as Partial<ChallengeRecord> | undefined;
    if (!r || typeof r !== 'object') continue;
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
    const tries = n(r.tries), clears = Math.min(n(r.clears), n(r.tries));
    out[c.id] = { tries, clears, firstClearAt: clears ? n(r.firstClearAt) : 0 };
  }
  return out;
}
