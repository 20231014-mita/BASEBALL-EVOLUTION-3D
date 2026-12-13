import { useState } from 'react';
import { useGame } from '../store';
import { Confirm, RatingBar, TopBar } from '../common';
import { PlayerDetail } from '../PlayerDetail';
import { createSession, createTrainingPlayer, doTurn, turnLabel } from '../../core/training';
import { TRAINING_MENUS, overall, rankLetter, xpToNext } from '../../core/development';
import { Rng } from '../../core/rng';
import { autoLineup } from '../../core/generate';
import { ROSTER_MAX, userTeam } from '../../core/season';
import { GROWTH_LABEL, POS_LABEL, type GrowthType, type Hand, type Position } from '../../core/types';

const POSITIONS: Position[] = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];

export function TrainingScreen({ onBack }: { onBack: () => void }) {
  const { data } = useGame();
  const tr = data!.training;
  return (
    <div className="screen">
      <TopBar title="選手育成" onBack={onBack} />
      <div className="scroll">{!tr || tr.registered ? <CreatePlayer /> : <TrainingMain />}</div>
    </div>
  );
}

function CreatePlayer() {
  const { data, mutate, toast } = useGame();
  const [name, setName] = useState('');
  const [pos, setPos] = useState<Position>('SS');
  const [bats, setBats] = useState<Hand | 'S'>('R');
  const [throws, setThrows] = useState<Hand>('R');
  const [growth, setGrowth] = useState<GrowthType>('normal');
  const [num, setNum] = useState(1);
  const [skin, setSkin] = useState(1);
  const [hair, setHair] = useState(0);
  const [height, setHeight] = useState(180);
  const [build, setBuild] = useState(1);
  const [beard, setBeard] = useState(false);
  const prev = data!.training?.registered ? data!.training.player : null;
  const start = () => {
    if (!name.trim()) { toast('選手名を入力してください', 'error'); return; }
    const p = createTrainingPlayer({ name: name.trim(), pos, bats, throws, growth, number: num, appearance: { skin, hair, height, build, beard } }, new Rng(Date.now() % 1e9));
    mutate((d) => { d.training = createSession(p); }, { immediate: true });
    toast('育成スタート！', 'success');
  };
  const skins = ['#f3d2b3', '#e0b48c', '#c08a5c', '#8a5a3a'];
  const hairs = ['#1a1a1a', '#4a2f1a', '#8a6a3a', '#c9b37a', '#888'];
  return (
    <>
      {prev && <div className="panel">前回育成した <b>{prev.name}</b> はチームに登録済みです。新しい選手を育成できます。</div>}
      <div className="panel">
        <h2>新しい選手を作成</h2>
        <p className="muted small-t">高校卒業したての18歳。3年間（36ターン）の練習・試合で鍛え、プロのチームに登録しましょう。</p>
        <label className="f">名前<input type="text" maxLength={10} value={name} onChange={(e) => setName(e.target.value)} placeholder="例：山田 太郎" data-testid="tr-name" /></label>
        <div className="f" style={{ marginTop: 8 }}>ポジション</div>
        <div className="row">{POSITIONS.map((p) => <button key={p} className={`btn small ${pos === p ? 'gold' : 'ghost'}`} onClick={() => setPos(p)} data-testid={`tr-pos-${p}`}>{POS_LABEL[p]}</button>)}</div>
        <div className="row" style={{ marginTop: 8 }}>
          <label className="f">投げ<select value={throws} onChange={(e) => setThrows(e.target.value as Hand)}><option value="R">右投</option><option value="L">左投</option></select></label>
          <label className="f">打ち<select value={bats} onChange={(e) => setBats(e.target.value as Hand | 'S')}><option value="R">右打</option><option value="L">左打</option><option value="S">両打</option></select></label>
          <label className="f">背番号<input type="number" min={0} max={99} value={num} onChange={(e) => setNum(Math.max(0, Math.min(99, Number(e.target.value) || 0)))} style={{ width: 70 }} /></label>
        </div>
        <div className="f" style={{ marginTop: 8 }}>成長タイプ</div>
        <div className="row">{(['early', 'normal', 'late'] as GrowthType[]).map((g) => <button key={g} className={`btn small ${growth === g ? 'gold' : 'ghost'}`} onClick={() => setGrowth(g)}>{GROWTH_LABEL[g]}</button>)}</div>
        <p className="muted small-t">早熟：若いうちに伸びるが衰えも早い／晩成：30歳前後まで伸び続ける</p>
      </div>
      <div className="panel">
        <h2>外見</h2>
        <div className="f">肌</div>
        <div className="row">{skins.map((c, i) => <button key={i} aria-label={`肌${i + 1}`} className={`swatch ${skin === i ? 'on' : ''}`} style={{ background: c }} onClick={() => setSkin(i)} />)}</div>
        <div className="f" style={{ marginTop: 8 }}>髪</div>
        <div className="row">{hairs.map((c, i) => <button key={i} aria-label={`髪${i + 1}`} className={`swatch ${hair === i ? 'on' : ''}`} style={{ background: c }} onClick={() => setHair(i)} />)}</div>
        <label className="f" style={{ marginTop: 8 }}>身長 {height}cm<input type="range" min={165} max={198} value={height} onChange={(e) => setHeight(Number(e.target.value))} /></label>
        <label className="f">体格 {build < 0.95 ? '細身' : build > 1.08 ? 'がっしり' : '標準'}<input type="range" min={0.88} max={1.18} step={0.01} value={build} onChange={(e) => setBuild(Number(e.target.value))} /></label>
        <label className="row small-t"><input type="checkbox" checked={beard} onChange={(e) => setBeard(e.target.checked)} /> ひげ</label>
      </div>
      <button className="btn gold big" style={{ width: '100%' }} onClick={start} data-testid="tr-start">育成スタート</button>
    </>
  );
}

function TrainingMain() {
  const { data, mutate, toast } = useGame();
  const s = data!.training!;
  const p = s.player;
  const [last, setLast] = useState<string[]>([]);
  const [detail, setDetail] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const menus = TRAINING_MENUS.filter((m) => m.forPitcher === 'both' || m.forPitcher === p.isPitcher);
  const act = (a: string) => {
    let lines: string[] = [];
    mutate((d) => {
      const r = doTurn(d.training!, a, new Rng(Date.now() % 1e9));
      lines = r.event ? [...r.lines, `★ ${r.event}`] : r.lines;
    }, { immediate: true });
    setLast(lines);
  };
  const register = () => {
    const lg = data!.league;
    const t = userTeam(lg);
    if (t.roster.length >= ROSTER_MAX) { toast(`登録枠がいっぱいです（${ROSTER_MAX}人）。チーム編成で選手を自由契約にしてください`, 'error'); return; }
    mutate((d) => {
      const pl = structuredClone(d.training!.player);
      const tt = userTeam(d.league);
      if (tt.roster.some((id) => d.league.players[id].number === pl.number)) pl.number = [...Array(100).keys()].find((n) => !tt.roster.some((id) => d.league.players[id].number === n)) ?? 99;
      pl.fatigue = 0;
      pl.injuryDays = 0;
      d.league.players[pl.id] = pl;
      tt.roster.push(pl.id);
      if (pl.isPitcher) tt.bullpen.unshift(pl.id);
      autoLineup(tt, d.league.players);
      d.training!.registered = true;
      d.league.news.unshift(`育成選手 ${pl.name} がチームに加入！`);
    }, { immediate: true });
    toast(`${p.name}をチームに登録しました！`, 'success');
  };
  const injured = (p.injuryDays ?? 0) > 0;
  return (
    <>
      <div className="panel">
        <div className="row">
          <div className="grow">
            <div className="muted small-t">{turnLabel(s.turn)}（残り{s.maxTurns - s.turn}ターン）</div>
            <h2 style={{ margin: '2px 0' }} data-testid="tr-player">{p.name}　<span className="small-t">{p.isPitcher ? '投手' : POS_LABEL[p.pos]}・{p.age}歳・総合{rankLetter(overall(p))}</span></h2>
            <div className="small-t">Lv{p.level}（次まで{xpToNext(p.level) - p.xp}）　ポイント <b className="gold-t">{p.points}</b>　調子 {'★'.repeat(p.condition)}{'☆'.repeat(5 - p.condition)}　監督評価 {s.trust}</div>
          </div>
          <button className="btn small" onClick={() => setDetail(true)} data-testid="tr-detail">能力・強化</button>
        </div>
        <RatingBar label="疲労" value={p.fatigue} />
        {injured && <p style={{ color: 'var(--red)' }}>ケガ（あと{p.injuryDays}日）：休養か通院を選びましょう</p>}
        <div className="progress"><i style={{ width: `${(s.turn / s.maxTurns) * 100}%` }} /></div>
      </div>
      {!s.finished ? (
        <div className="panel">
          <h2>今週の行動</h2>
          <div className="grid3">
            {menus.map((m) => (
              <button key={m.id} className="btn ghost" style={{ flexDirection: 'column', alignItems: 'flex-start' }} disabled={injured && m.id !== 'rest'} onClick={() => act(m.id)} data-testid={`tr-act-${m.id}`}>
                <b>{m.name}</b><span className="small-t muted">{m.desc}</span>
              </button>
            ))}
            <button className="btn ghost" style={{ flexDirection: 'column', alignItems: 'flex-start' }} disabled={injured} onClick={() => act('game')} data-testid="tr-act-game"><b>練習試合</b><span className="small-t muted">経験値大・監督評価アップ</span></button>
            <button className="btn ghost" style={{ flexDirection: 'column', alignItems: 'flex-start' }} onClick={() => act('hospital')}><b>通院</b><span className="small-t muted">ケガ・疲労の回復</span></button>
          </div>
          {p.fatigue > 70 && <p className="small-t" style={{ color: 'var(--red)' }}>疲労がたまっています。無理をするとケガをしやすくなります。</p>}
        </div>
      ) : (
        <div className="panel" style={{ borderColor: 'var(--gold)' }}>
          <h2>育成完了！</h2>
          <p>3年間の成果：総合 {rankLetter(overall(p))}（{overall(p)}）。残りのポイントで能力を強化してから登録しましょう。</p>
          <button className="btn gold" onClick={register} data-testid="tr-register">チームに登録する</button>
        </div>
      )}
      {last.length > 0 && <div className="panel" data-testid="tr-result">{last.map((l, i) => <div key={i}>{l}</div>)}</div>}
      <div className="panel">
        <h2>育成日誌</h2>
        <div className="logcol">{[...s.log].reverse().slice(0, 40).map((l, i) => <div key={i}><span className="muted">{turnLabel(Math.max(0, l.turn - 1))}</span> {l.text}</div>)}</div>
      </div>
      <button className="btn red small" onClick={() => setConfirmQuit(true)}>この育成をやめる</button>
      {detail && (
        <div className="modal-bg" onClick={() => setDetail(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="row"><h2 className="grow">{p.name}</h2><button className="btn small ghost" onClick={() => setDetail(false)}>閉じる</button></div>
            <PlayerDetail p={p} editable onChange={(fn) => mutate((d) => fn(d.training!.player))} />
          </div>
        </div>
      )}
      {confirmQuit && <Confirm danger title="育成の中止" message={`${p.name}の育成データを破棄します。よろしいですか？`} onNo={() => setConfirmQuit(false)}
        onYes={() => { mutate((d) => { d.training = undefined; }, { immediate: true }); setConfirmQuit(false); toast('育成を中止しました'); }} />}
    </>
  );
}
