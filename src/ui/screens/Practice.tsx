import { useState } from 'react';
import { useGame } from '../store';
import { TopBar } from '../common';
import { Drill, type DrillKind, type DrillSummary } from '../Drill';
import { createMatch, type MatchState } from '../../core/match';
import { userTeam } from '../../core/season';
import { DIFFICULTY_LABEL, POS_LABEL, type Difficulty } from '../../core/types';

const DRILLS: { id: DrillKind; name: string; desc: string }[] = [
  { id: 'tutorial', name: 'チュートリアル', desc: '操作方法を順番に学べます（遅めの直球・打撃アシストON）' },
  { id: 'batting', name: 'バッティング練習', desc: 'CPU投手の球を打ち返す。打球速度・角度・飛距離を表示' },
  { id: 'pitching', name: 'ピッチング練習', desc: '球種とコースを選んでCPU打者と対戦。ストライク率を計測' },
  { id: 'fielding', name: '守備練習', desc: 'ランナーありの状況で打球処理。送球先を自分で選ぶ（手動守備）' },
  { id: 'running', name: '走塁練習', desc: '一塁走者で盗塁のタイミングや進塁判断を練習（手動走塁）' },
];

export function PracticeScreen({ onBack }: { onBack: () => void }) {
  const { data, mutate, settings } = useGame();
  const lg = data!.league;
  const t = userTeam(lg);
  const [kind, setKind] = useState<DrillKind>(settings.tutorialDone ? 'batting' : 'tutorial');
  const [diff, setDiff] = useState<Difficulty>(settings.difficulty as Difficulty);
  const [mix, setMix] = useState<'straight' | 'mixed'>('mixed');
  const hitters = t.roster.map((id) => lg.players[id]).filter((p) => p && !p.isPitcher);
  const pitchers = t.roster.map((id) => lg.players[id]).filter((p) => p && p.isPitcher);
  const [batter, setBatter] = useState(t.lineup[0]?.playerId ?? hitters[0]?.id);
  const [pitcher, setPitcher] = useState(t.rotation[0] ?? pitchers[0]?.id);
  const [running, setRunning] = useState<MatchState | null>(null);
  const [last, setLast] = useState<DrillSummary | null>(null);

  const start = () => {
    const opp = lg.teams.find((x) => !x.isUser)!;
    const userBats = kind === 'batting' || kind === 'tutorial' || kind === 'running';
    const st = createMatch({
      away: userBats ? t : opp, home: userBats ? opp : t, players: lg.players,
      settings: { innings: 9, dh: true, stadium: t.stadium, time: 'day', difficulty: diff, extraLimit: 12, mode: 'practice' },
      awayControl: userBats ? 'human' : 'cpu', homeControl: userBats ? 'cpu' : 'human',
      homeStarter: !userBats && kind === 'pitching' ? pitcher : undefined,
    });
    if (userBats && (kind === 'batting' || kind === 'tutorial')) {
      const i = st.away.order.indexOf(batter);
      if (i >= 0) st.away.idx = i; else { st.away.order[0] = batter; st.away.pos[batter] = 'DH'; st.away.idx = 0; }
    }
    if (kind === 'running') {
      // put the fastest runner on first: the order[ (idx+1) ] slot is used as a runner by the drill
      const fast = [...st.away.order].sort((a, b) => st.players[b].bat.speed - st.players[a].bat.speed)[0];
      const rest = st.away.order.filter((x) => x !== fast);
      st.away.order = [rest[0], fast, ...rest.slice(1)];
      st.away.idx = 0;
    }
    setRunning(st);
  };

  if (running) {
    return <Drill kind={kind} state={running} difficulty={diff} pitchMix={mix} onExit={(s) => {
      setRunning(null);
      setLast(s);
      if (kind === 'tutorial') mutate(() => {});
    }} />;
  }

  return (
    <div className="screen">
      <TopBar title="練習モード" onBack={onBack} />
      <div className="scroll">
        <div className="grid2">
          {DRILLS.map((d) => (
            <button key={d.id} className={`tile ${kind === d.id ? 'active' : ''}`} onClick={() => setKind(d.id)} data-testid={`drill-${d.id}`}>
              <div className="t-title">{d.name}</div>
              <div className="t-sub">{d.desc}</div>
            </button>
          ))}
        </div>
        <div className="panel">
          <h2>設定</h2>
          {(kind === 'batting' || kind === 'tutorial') && (
            <>
              <label className="f">打者
                <select value={batter} onChange={(e) => setBatter(e.target.value)}>{hitters.map((p) => <option key={p.id} value={p.id}>{p.name}（{POS_LABEL[p.pos]}）</option>)}</select>
              </label>
              {kind === 'batting' && <div className="row" style={{ marginTop: 8 }}>
                <button className={`btn small ${mix === 'straight' ? 'gold' : 'ghost'}`} onClick={() => setMix('straight')}>直球のみ</button>
                <button className={`btn small ${mix === 'mixed' ? 'gold' : 'ghost'}`} onClick={() => setMix('mixed')}>変化球まじり（実戦配球）</button>
              </div>}
            </>
          )}
          {kind === 'pitching' && (
            <label className="f">投手
              <select value={pitcher} onChange={(e) => setPitcher(e.target.value)}>{pitchers.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.pit!.velocity}km）</option>)}</select>
            </label>
          )}
          {kind !== 'tutorial' && (
            <>
              <div className="f" style={{ marginTop: 8 }}>相手CPUの強さ</div>
              <div className="row">{([1, 2, 3, 4, 5] as Difficulty[]).map((n) => <button key={n} className={`btn small ${diff === n ? 'gold' : 'ghost'}`} onClick={() => setDiff(n)}>{DIFFICULTY_LABEL[n]}</button>)}</div>
            </>
          )}
        </div>
        {last && (
          <div className="panel" data-testid="practice-last">
            <h2>前回の結果</h2>
            <p className="small-t">{last.attempts}球　安打{last.hits}　HR{last.hr}　奪三振{last.ks}　アウト{last.outs}　盗塁{last.steals}/{last.steals + last.caught}</p>
            <div className="logcol">{last.lines.slice(0, 10).map((l, i) => <div key={i}>{l}</div>)}</div>
          </div>
        )}
        <button className="btn gold big" style={{ width: '100%' }} onClick={start} data-testid="start-practice">練習開始</button>
      </div>
    </div>
  );
}
