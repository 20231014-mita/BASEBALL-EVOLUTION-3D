import type { MatchState } from '../core/match';
import type { SaveData } from '../save/db';
import { ACHIEVEMENTS, type AchievementDef, matchAchievements, recordAchievements, unlock } from '../core/achievements';
import { type Analysis, accumulate, sanitizeAnalysis } from '../core/analysis';

/** Unlocked achievements stored in SaveData.ext (validated on every read). */
export function achievementsOf(d: SaveData): Record<string, number> {
  const raw = d.ext?.achievements;
  const out: Record<string, number> = {};
  if (raw && typeof raw === 'object') {
    for (const a of ACHIEVEMENTS) {
      const v = (raw as Record<string, unknown>)[a.id];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[a.id] = v;
    }
  }
  return out;
}
export function analysisOf(d: SaveData): Analysis { return sanitizeAnalysis(d.ext?.analysis); }
/** Title (称号) the player chose to display; must belong to an unlocked achievement. */
export function titleOf(d: SaveData): string | null {
  const id = d.ext?.title;
  if (typeof id !== 'string') return null;
  const a = ACHIEVEMENTS.find((x) => x.id === id);
  return a && achievementsOf(d)[id] ? a.title : null;
}

/** Re-check record-based achievements (e.g. after a Home Run Derby). Returns new unlocks. */
export function checkRecordAchievements(d: SaveData): AchievementDef[] {
  const un = achievementsOf(d);
  const fresh = unlock(un, recordAchievements(d.records));
  if (fresh.length) d.ext = { ...d.ext, achievements: un };
  return fresh;
}

/** Record a finished match into the save's records/history. userSide = which side the user controlled. */
export function recordResult(d: SaveData, s: MatchState, mode: string, userSide: 'away' | 'home' | null): AchievementDef[] {
  const r = d.records;
  r.totalGames++;
  if (userSide) {
    if (s.winner === 'tie') r.ties++;
    else if (s.winner === userSide) r.wins++;
    else r.losses++;
  }
  const result = s.winner === 'tie' ? '引分' : userSide ? (s.winner === userSide ? '勝ち' : '負け') : s.winner === 'home' ? `${s.home.short}勝` : `${s.away.short}勝`;
  r.gameHistory.unshift({ date: new Date().toLocaleString('ja-JP'), mode, away: s.away.name, home: s.home.name, score: `${s.score.away}-${s.score.home}`, result });
  r.gameHistory = r.gameHistory.slice(0, 60);
  // data analysis (user's own at-bats / pitches) and achievements
  const an = accumulate(analysisOf(d), s);
  const un = achievementsOf(d);
  const fresh = unlock(un, [...matchAchievements({ s, userSide }), ...recordAchievements(r)]);
  d.ext = { ...d.ext, analysis: an, achievements: un };
  return fresh;
}

export function modeLabel(mode: MatchState['settings']['mode']): string {
  return { exhibition: 'エキシビション', season: 'シーズン', career: 'キャリア', derby: 'HRダービー', practice: '練習', manager: '監督', playoff: 'プレーオフ' }[mode];
}

export function announceUnlocks(list: AchievementDef[], toast: (msg: string, kind?: 'info' | 'error' | 'success') => void) {
  for (const a of list) toast(`🏅 実績解除：${a.name}（称号「${a.title}」）`, 'success');
}
