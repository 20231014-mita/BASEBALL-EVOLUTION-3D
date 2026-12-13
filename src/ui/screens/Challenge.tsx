import { useState } from 'react';
import { useGame } from '../store';
import { TopBar } from '../common';
import { MatchScreen } from '../MatchScreen';
import type { MatchState } from '../../core/match';
import { CHALLENGES, type ChallengeDef, cleared, sanitizeChallengeRecords, setupChallenge } from '../../core/challenge';
import { autoLineup } from '../../core/generate';
import { userTeam } from '../../core/season';
import { overall } from '../../core/development';
import type { Player, Team } from '../../core/types';

/** average overall of the 20 best players on the roster */
function teamOverall(t: Team, players: Record<string, Player>): number {
  const v = t.roster.map((id) => players[id]).filter(Boolean).map(overall).sort((a, b) => b - a).slice(0, 20);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0;
}
import { announceUnlocks, recordResult } from '../flow';

export function ChallengeScreen({ onBack }: { onBack: () => void }) {
  const { data, mutate, toast } = useGame();
  const lg = data!.league;
  const recs = sanitizeChallengeRecords(data!.ext?.challenges);
  const others = lg.teams.filter((t) => !t.isUser);
  // default opponent: the strongest CPU team
  const strongest = [...others].sort((a, b) => teamOverall(b, lg.players) - teamOverall(a, lg.players))[0];
  const [opp, setOpp] = useState(strongest.id);
  const [playing, setPlaying] = useState<{ def: ChallengeDef; state: MatchState } | null>(null);

  const start = (def: ChallengeDef) => {
    const user = userTeam(lg);
    const o = lg.teams.find((t) => t.id === opp)!;
    autoLineup(o, lg.players);
    setPlaying({ def, state: setupChallenge(def, user, o, lg.players, user.stadium) });
  };

  if (playing) {
    const userSide = playing.def.userHome ? 'home' : 'away';
    return <MatchScreen state={playing.state} title={`チャレンジ：${playing.def.name}`} allowSuspend={false}
      onExit={(r) => {
        const ok = r.finished && cleared(r.state, userSide);
        const id = playing.def.id;
        mutate((d) => {
          const all = sanitizeChallengeRecords(d.ext?.challenges);
          const cur = all[id] ?? { tries: 0, clears: 0, firstClearAt: 0 };
          cur.tries++;
          if (ok) { cur.clears++; if (!cur.firstClearAt) cur.firstClearAt = Date.now(); }
          all[id] = cur;
          d.ext = { ...d.ext, challenges: all };
          if (r.finished) announceUnlocks(recordResult(d, r.state, 'チャレンジ', userSide), toast);
        }, { immediate: true });
        toast(ok ? `チャレンジ成功！「${playing.def.name}」` : r.finished ? 'チャレンジ失敗…もう一度挑戦しよう' : 'チャレンジを中断しました（失敗扱い）', ok ? 'success' : 'info');
        setPlaying(null);
      }} />;
  }

  const clearedCount = CHALLENGES.filter((c) => recs[c.id]?.clears).length;
  return (
    <div className="screen" data-testid="challenge-screen">
      <TopBar title={`チャレンジ（${clearedCount}/${CHALLENGES.length} クリア）`} onBack={onBack} />
      <div className="scroll">
        <div className="panel" style={{ maxWidth: 980, margin: '0 auto 12px' }}>
          <label className="f">相手チーム（CPU）
            <select value={opp} onChange={(e) => setOpp(e.target.value)} data-testid="challenge-opp">{others.map((t) => <option key={t.id} value={t.id}>{t.city}{t.name}（総合 {teamOverall(t, lg.players)}）</option>)}</select>
          </label>
          <p className="muted small-t">試合の途中の場面から始まります。勝てばクリア。途中でやめると失敗として記録されます。CPUに特別な補正はありません。</p>
        </div>
        <div className="menu-grid">
          {CHALLENGES.map((c) => {
            const r = recs[c.id];
            return (
              <div key={c.id} className="panel" data-testid={`challenge-${c.id}`}>
                <h2>{r?.clears ? '✅ ' : ''}{c.name}</h2>
                <p className="small-t">{c.desc}</p>
                <p className="muted small-t">あなたは{c.userHome ? '後攻' : '先攻'}・{c.inning}回{c.half === 'top' ? '表' : '裏'}・{c.score[0]}対{c.score[1]}・{c.outs}アウト ／ 挑戦 {r?.tries ?? 0}回・成功 {r?.clears ?? 0}回</p>
                <button className="btn gold" onClick={() => start(c)} data-testid={`start-${c.id}`}>挑戦する</button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
