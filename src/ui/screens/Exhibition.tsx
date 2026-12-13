import { useState } from 'react';
import { useGame } from '../store';
import { Logo, TopBar } from '../common';
import { MatchScreen } from '../MatchScreen';
import { createMatch, type MatchState } from '../../core/match';
import { STADIUMS } from '../../core/field';
import { DIFFICULTY_LABEL, TIME_LABEL, type Difficulty, type TimeOfDay } from '../../core/types';
import { autoLineup } from '../../core/generate';
import { announceUnlocks, recordResult } from '../flow';

export function ExhibitionScreen({ onBack }: { onBack: () => void }) {
  const { data, mutate, settings, toast } = useGame();
  const lg = data!.league;
  const [mine, setMine] = useState(lg.userTeamId);
  const [opp, setOpp] = useState(lg.teams.find((t) => t.id !== lg.userTeamId)!.id);
  const [innings, setInnings] = useState(3);
  const [diff, setDiff] = useState<Difficulty>(settings.difficulty);
  const [stadium, setStadium] = useState(0);
  const [time, setTime] = useState<TimeOfDay>('night');
  const [dh, setDh] = useState(true);
  const [home, setHome] = useState(true);
  const [control, setControl] = useState<'human' | 'manager' | 'cpu'>('human');
  const sus = data!.suspended?.kind === 'exhibition' ? data!.suspended : undefined;
  const [match, setMatch] = useState<MatchState | null>(null);

  const start = () => {
    const a = lg.teams.find((t) => t.id === (home ? opp : mine))!;
    const h = lg.teams.find((t) => t.id === (home ? mine : opp))!;
    for (const t of [a, h]) if (!t.isUser) autoLineup(t, lg.players);
    const st = createMatch({
      away: a, home: h, players: lg.players,
      settings: { innings, dh, stadium, time, difficulty: diff, extraLimit: Math.max(innings + 3, 4), mode: 'exhibition' },
      awayControl: home ? 'cpu' : control, homeControl: home ? control : 'cpu',
    });
    setMatch(st);
  };

  if (match) {
    const userSide = match.away.control !== 'cpu' ? 'away' : match.home.control !== 'cpu' ? 'home' : null;
    return <MatchScreen state={match} title="エキシビションマッチ"
      onAutosave={(s) => mutate((d) => { d.suspended = { kind: 'exhibition', state: s, savedAt: Date.now() }; })}
      onExit={(r) => {
        mutate((d) => {
          if (r.suspended) d.suspended = { kind: 'exhibition', state: r.state, savedAt: Date.now() };
          else {
            d.suspended = undefined;
            if (r.finished) announceUnlocks(recordResult(d, r.state, 'エキシビション', userSide), toast);
          }
        }, { immediate: true });
        setMatch(null);
      }} />;
  }

  return (
    <div className="screen">
      <TopBar title="クイックマッチ" onBack={onBack} />
      <div className="scroll">
        {sus && (
          <div className="panel" style={{ borderColor: 'var(--gold)' }}>
            <div className="row"><div className="grow">中断した試合：{sus.state.away.short} {sus.state.score.away}-{sus.state.score.home} {sus.state.home.short}</div>
              <button className="btn gold" onClick={() => setMatch(sus.state)} data-testid="resume-exhibition">再開</button>
              <button className="btn ghost small" onClick={() => mutate((d) => { d.suspended = undefined; })}>破棄</button>
            </div>
          </div>
        )}
        <div className="grid2">
          <div className="panel">
            <h2>対戦カード</h2>
            <label className="f">自チーム
              <select value={mine} onChange={(e) => setMine(e.target.value)}>{lg.teams.map((t) => <option key={t.id} value={t.id}>{t.city}{t.name}</option>)}</select>
            </label>
            <label className="f" style={{ marginTop: 8 }}>対戦相手（CPU）
              <select value={opp} onChange={(e) => setOpp(e.target.value)} data-testid="opp-select">{lg.teams.filter((t) => t.id !== mine).map((t) => <option key={t.id} value={t.id}>{t.city}{t.name}</option>)}</select>
            </label>
            <div className="row" style={{ marginTop: 12, justifyContent: 'center', gap: 18 }}>
              <Logo logo={lg.teams.find((t) => t.id === mine)!.logo} size={64} />
              <b style={{ fontSize: 22 }}>VS</b>
              <Logo logo={lg.teams.find((t) => t.id === opp)?.logo ?? lg.teams[0].logo} size={64} />
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className={`btn small ${home ? 'gold' : 'ghost'}`} onClick={() => setHome(true)}>ホーム（後攻）</button>
              <button className={`btn small ${!home ? 'gold' : 'ghost'}`} onClick={() => setHome(false)}>ビジター（先攻）</button>
            </div>
          </div>
          <div className="panel">
            <h2>試合設定</h2>
            <div className="f">イニング</div>
            <div className="row">{[1, 3, 6, 9].map((n) => <button key={n} className={`btn small ${innings === n ? 'gold' : 'ghost'}`} onClick={() => setInnings(n)} data-testid={`inn-${n}`}>{n}回</button>)}</div>
            <div className="f" style={{ marginTop: 8 }}>CPUの強さ</div>
            <div className="row">{([1, 2, 3, 4, 5] as Difficulty[]).map((n) => <button key={n} className={`btn small ${diff === n ? 'gold' : 'ghost'}`} onClick={() => setDiff(n)}>{DIFFICULTY_LABEL[n]}</button>)}</div>
            <div className="row" style={{ marginTop: 8 }}>
              <label className="f grow">球場<select value={stadium} onChange={(e) => setStadium(Number(e.target.value))} data-testid="stadium-select">{STADIUMS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              <label className="f grow">時間帯<select value={time} onChange={(e) => setTime(e.target.value as TimeOfDay)} data-testid="time-select">{(['morning', 'day', 'evening', 'night'] as TimeOfDay[]).map((t) => <option key={t} value={t}>{TIME_LABEL[t]}</option>)}</select></label>
            </div>
            <label className="row small-t" style={{ marginTop: 8 }}><input type="checkbox" checked={dh} onChange={(e) => setDh(e.target.checked)} /> DH制</label>
            <div className="f" style={{ marginTop: 8 }}>操作</div>
            <div className="row">
              <button className={`btn small ${control === 'human' ? 'gold' : 'ghost'}`} onClick={() => setControl('human')} data-testid="control-play">自分でプレー</button>
              <button className={`btn small ${control === 'manager' ? 'gold' : 'ghost'}`} onClick={() => setControl('manager')} data-testid="control-manager">監督（采配のみ）</button>
              <button className={`btn small ${control === 'cpu' ? 'gold' : 'ghost'}`} onClick={() => setControl('cpu')} data-testid="control-watch">観戦</button>
            </div>
          </div>
        </div>
        <button className="btn gold" style={{ width: '100%', fontSize: 20, padding: 16 }} onClick={start} data-testid="start-match">プレイボール！</button>
      </div>
    </div>
  );
}
