import { useState } from 'react';
import { useGame } from '../store';
import { announceUnlocks, checkRecordAchievements } from '../flow';
import { TopBar } from '../common';
import { Drill, type DrillSummary } from '../Drill';
import { createMatch } from '../../core/match';
import { userTeam } from '../../core/season';
import { POS_LABEL } from '../../core/types';
import { STADIUMS } from '../../core/field';

export function DerbyScreen({ onBack }: { onBack: () => void }) {
  const { data, mutate, toast } = useGame();
  const lg = data!.league;
  const t = userTeam(lg);
  const hitters = t.roster.map((id) => lg.players[id]).filter((p) => p && !p.isPitcher).sort((a, b) => b.bat.power - a.bat.power);
  const [batter, setBatter] = useState(hitters[0]?.id ?? '');
  const [stadium, setStadium] = useState(t.stadium);
  const [outs, setOuts] = useState(10);
  const [time, setTime] = useState<'day' | 'night'>('night');
  const [playing, setPlaying] = useState<ReturnType<typeof createMatch> | null>(null);
  const [last, setLast] = useState<DrillSummary | null>(null);
  const rec = data!.records;

  const start = () => {
    const opp = lg.teams.find((x) => !x.isUser)!;
    const st = createMatch({ away: t, home: opp, players: lg.players, settings: { innings: 9, dh: true, stadium, time, difficulty: 3, extraLimit: 12, mode: 'derby' }, awayControl: 'human', homeControl: 'cpu' });
    // put the chosen batter at the plate
    const i = st.away.order.indexOf(batter);
    if (i >= 0) st.away.idx = i;
    else { st.away.order[0] = batter; st.away.idx = 0; st.away.pos[batter] = 'DH'; }
    setPlaying(st);
  };

  if (playing) {
    return <Drill kind="derby" state={playing} difficulty={3} maxOuts={outs} onExit={(s) => {
      setPlaying(null);
      setLast(s);
      const name = lg.players[batter]?.name ?? '';
      mutate((d) => {
        if (s.hr > d.records.derbyBestHR) { d.records.derbyBestHR = s.hr; d.records.derbyBestName = name; toast(`新記録！ ${s.hr}本`, 'success'); }
        if (s.longest > d.records.longestHR) { d.records.longestHR = s.longest; d.records.longestHRName = name; }
        announceUnlocks(checkRecordAchievements(d), toast);
      }, { immediate: true });
    }} />;
  }

  return (
    <div className="screen">
      <TopBar title="ホームラン競争" onBack={onBack} />
      <div className="scroll">
        <div className="panel">
          <h2>ルール</h2>
          <p className="small-t">打ちごろの直球を打ち返し、柵越えの本数を競います。ホームラン以外の打球・空振り・ファウル・見逃しストライクは1アウト。規定アウトで終了です。</p>
          <p>自己ベスト：<b className="gold-t">{rec.derbyBestHR}本</b>{rec.derbyBestName && `（${rec.derbyBestName}）`}　最長弾：<b>{rec.longestHR}m</b></p>
          {last && <p data-testid="derby-last">前回：{last.hr}本（最長 {last.longest}m）</p>}
        </div>
        <div className="panel">
          <h2>打者</h2>
          <div className="col" style={{ maxHeight: 260, overflow: 'auto' }}>
            {hitters.map((p) => (
              <button key={p.id} className={`btn small ${batter === p.id ? 'gold' : 'ghost'}`} onClick={() => setBatter(p.id)} style={{ justifyContent: 'flex-start' }}>
                {p.number} {p.name}（{POS_LABEL[p.pos]}）パワー{Math.floor(p.bat.power)} ミート{Math.floor(p.bat.contact)}
              </button>
            ))}
          </div>
        </div>
        <div className="panel">
          <h2>設定</h2>
          <div className="f">球場</div>
          <div className="row">{STADIUMS.map((s, i) => <button key={i} className={`btn small ${stadium === i ? 'gold' : 'ghost'}`} onClick={() => setStadium(i)}>{s.name}</button>)}</div>
          <div className="f" style={{ marginTop: 8 }}>アウト数</div>
          <div className="row">{[5, 10, 15].map((n) => <button key={n} className={`btn small ${outs === n ? 'gold' : 'ghost'}`} onClick={() => setOuts(n)}>{n}アウト</button>)}</div>
          <div className="f" style={{ marginTop: 8 }}>時間帯</div>
          <div className="row"><button className={`btn small ${time === 'day' ? 'gold' : 'ghost'}`} onClick={() => setTime('day')}>デーゲーム</button><button className={`btn small ${time === 'night' ? 'gold' : 'ghost'}`} onClick={() => setTime('night')}>ナイター</button></div>
        </div>
        <button className="btn gold big" style={{ width: '100%' }} disabled={!batter} onClick={start} data-testid="start-derby">スタート</button>
      </div>
    </div>
  );
}
