// Achievements (実績) and titles (称号). Evaluated from finished matches and the save's records;
// unlocked ids are stored in SaveData.ext.achievements as { id: unlockedAt }.
import type { MatchState, Side } from './match';
import type { BatStats } from './types';

export interface AchievementDef { id: string; name: string; desc: string; title: string }

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_win', name: '初勝利', desc: '自分のチームで初めて勝つ', title: 'ルーキー監督' },
  { id: 'wins_10', name: '10勝', desc: '通算10勝', title: '勝負師' },
  { id: 'wins_50', name: '50勝', desc: '通算50勝', title: '名将' },
  { id: 'games_100', name: '100試合', desc: '通算100試合をプレー', title: '鉄人' },
  { id: 'shutout', name: '完封勝利', desc: '相手を0点に抑えて勝つ', title: '鉄壁' },
  { id: 'no_hitter', name: 'ノーヒットノーラン', desc: '9回以上の試合で相手を無安打に抑えて勝つ', title: '無安打の支配者' },
  { id: 'walkoff', name: 'サヨナラ勝ち', desc: 'サヨナラで勝つ', title: '劇場型' },
  { id: 'extra_win', name: '延長戦を制す', desc: '延長戦で勝つ', title: '粘りの男' },
  { id: 'big_win', name: '大勝', desc: '10点差以上で勝つ', title: '猛打の主' },
  { id: 'hr3', name: '一発攻勢', desc: '1試合でチーム3本塁打以上', title: 'アーチスト' },
  { id: 'cycle', name: 'サイクルヒット', desc: '1人の打者が単打・二塁打・三塁打・本塁打をすべて打つ', title: 'サイクル男' },
  { id: 'k10', name: '奪三振ショー', desc: '1試合でチーム10奪三振以上（自分が守る試合）', title: 'ドクターK' },
  { id: 'derby10', name: 'ホームランキング', desc: 'ホームランダービーで10本以上', title: 'ホームランキング' },
];

export interface MatchFacts { s: MatchState; userSide: Side | null }
export interface RecordFacts { wins: number; totalGames: number; derbyBestHR: number }

const sum = (o: Record<string, BatStats>, k: keyof BatStats) => Object.values(o).reduce((a, b) => a + (b[k] ?? 0), 0);

/** ids satisfied by this finished match (only matches the user took part in count) */
export function matchAchievements({ s, userSide }: MatchFacts): string[] {
  if (!userSide || !s.over) return [];
  const opp: Side = userSide === 'away' ? 'home' : 'away';
  const me = s[userSide];
  const won = s.winner === userSide;
  const out: string[] = [];
  if (won) {
    if (s.score[opp] === 0) out.push('shutout');
    if (s[opp].H === 0 && s.inning >= 9) out.push('no_hitter');
    if (s.walkoff) out.push('walkoff');
    if (s.inning > s.settings.innings) out.push('extra_win');
    if (s.score[userSide] - s.score[opp] >= 10) out.push('big_win');
  }
  if (sum(me.bat, 'HR') >= 3) out.push('hr3');
  for (const b of Object.values(me.bat)) {
    if (b.HR > 0 && b.T > 0 && b.D > 0 && b.H - b.D - b.T - b.HR > 0) { out.push('cycle'); break; }
  }
  if (Object.values(me.pit).reduce((a, p) => a + p.SO, 0) >= 10) out.push('k10');
  return out;
}

export function recordAchievements(r: RecordFacts): string[] {
  const out: string[] = [];
  if (r.wins >= 1) out.push('first_win');
  if (r.wins >= 10) out.push('wins_10');
  if (r.wins >= 50) out.push('wins_50');
  if (r.totalGames >= 100) out.push('games_100');
  if (r.derbyBestHR >= 10) out.push('derby10');
  return out;
}

/** Adds newly satisfied ids to `unlocked` (mutates) and returns the new ones. */
export function unlock(unlocked: Record<string, number>, ids: string[], now = Date.now()): AchievementDef[] {
  const fresh: AchievementDef[] = [];
  for (const id of ids) {
    if (unlocked[id]) continue;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) continue;
    unlocked[id] = now;
    fresh.push(def);
  }
  return fresh;
}
