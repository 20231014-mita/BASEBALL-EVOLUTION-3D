import type { MatchState } from '../core/match';
import type { SaveData } from '../save/db';

/** Record a finished match into the save's records/history. userSide = which side the user controlled. */
export function recordResult(d: SaveData, s: MatchState, mode: string, userSide: 'away' | 'home' | null) {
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
}

export function modeLabel(mode: MatchState['settings']['mode']): string {
  return { exhibition: 'エキシビション', season: 'シーズン', career: 'キャリア', derby: 'HRダービー', practice: '練習', manager: '監督', playoff: 'プレーオフ' }[mode];
}
