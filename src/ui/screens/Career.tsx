import { useState } from 'react';
import { useGame } from '../store';
import { Confirm, Modal, RatingBar, TopBar } from '../common';
import { PlayerDetail } from '../PlayerDetail';
import { SeasonScreen } from './Season';
import { createLeague, team, userTeam, ensureCareerSlot } from '../../core/season';
import { createTrainingPlayer } from '../../core/training';
import { TEAM_TEMPLATES, autoLineup } from '../../core/generate';
import { TRAINING_MENUS, applyTraining, overall, rankLetter, xpToNext } from '../../core/development';
import { Rng } from '../../core/rng';
import { POS_LABEL, avg, era, fmt3, ipStr, type Player, type Position } from '../../core/types';

export function CareerScreen({ onBack }: { onBack: () => void }) {
  const { data } = useGame();
  if (!data!.career) return <CareerSetup onBack={onBack} />;
  return <SeasonScreen onBack={onBack} manager={false} career header={<CareerHeader />} />;
}

function CareerSetup({ onBack }: { onBack: () => void }) {
  const { data, mutate, toast } = useGame();
  const own = Object.values(data!.league.players).filter((p) => p.isUserCreated && !p.retired);
  const [src, setSrc] = useState<string>(own[0]?.id ?? 'new');
  const [name, setName] = useState('');
  const [pos, setPos] = useState<Position>('CF');
  const [tpl, setTpl] = useState(0);
  const [games, setGames] = useState(30);
  const [innings, setInnings] = useState(9);
  const start = () => {
    let p: Player;
    if (src === 'new') {
      if (!name.trim()) { toast('選手名を入力してください', 'error'); return; }
      p = createTrainingPlayer({ name: name.trim(), pos, bats: 'R', throws: 'R', growth: 'normal', number: pos === 'P' ? 18 : 7, appearance: { skin: 1, hair: 0, height: 180, build: 1, beard: false } }, new Rng(Date.now() % 1e9));
      p.age = 22;
      // college-level rookie
      for (const k of Object.keys(p.bat) as (keyof typeof p.bat)[]) p.bat[k] = Math.min(99, p.bat[k] + 8);
      if (p.pit) { p.pit.control += 8; p.pit.stamina += 8; p.pit.breaking += 6; p.pit.velocity += 6; }
    } else {
      p = structuredClone(data!.league.players[src]);
      p.season = { bat: { ...p.season.bat }, pit: { ...p.season.pit } };
    }
    mutate((d) => {
      const lg = createLeague({ userTemplate: tpl, gamesPerTeam: games, innings, dh: true, difficulty: d.league.settings.difficulty, control: 'play', kind: 'career' });
      const t = userTeam(lg);
      const pl = structuredClone(p);
      for (const k of Object.keys(pl.season.bat) as (keyof typeof pl.season.bat)[]) pl.season.bat[k] = 0;
      for (const k of Object.keys(pl.season.pit) as (keyof typeof pl.season.pit)[]) pl.season.pit[k] = 0;
      if (t.roster.some((id) => lg.players[id].number === pl.number)) pl.number = [...Array(100).keys()].find((n) => !t.roster.some((id) => lg.players[id].number === n)) ?? 99;
      lg.players[pl.id] = pl;
      t.roster.push(pl.id);
      lg.careerPlayerId = pl.id;
      autoLineup(t, lg.players);
      ensureCareerSlot(lg, t);
      lg.news.unshift(`${pl.name} が ${t.city}${t.name} に入団！ プロ野球人生が始まる`);
      d.career = lg;
    }, { immediate: true });
    toast('キャリアモード開始！', 'success');
  };
  return (
    <div className="screen">
      <TopBar title="キャリアモード" onBack={onBack} />
      <div className="scroll">
        <div className="panel">
          <h2>一人の選手としてプロ野球人生を歩む</h2>
          <p className="small-t muted">自分の選手が打席に立つ・マウンドに上がる場面だけを操作し、それ以外は自動で進行します。成績で経験値を稼ぎ、能力を伸ばし、タイトルや日本一を目指しましょう。引退するまで何シーズンでも続けられます。</p>
        </div>
        <div className="panel">
          <h2>選手</h2>
          <div className="col">
            {own.map((p) => <button key={p.id} className={`btn small ${src === p.id ? 'gold' : 'ghost'}`} onClick={() => setSrc(p.id)}>育成選手：{p.name}（{p.isPitcher ? '投手' : POS_LABEL[p.pos]}・総合{rankLetter(overall(p))}）</button>)}
            <button className={`btn small ${src === 'new' ? 'gold' : 'ghost'}`} onClick={() => setSrc('new')} data-testid="career-new">新しくルーキーを作る</button>
          </div>
          {own.length === 0 && <p className="muted small-t">「選手育成」で作った選手を使うこともできます。</p>}
          {src === 'new' && (
            <div style={{ marginTop: 8 }}>
              <label className="f">名前<input type="text" value={name} maxLength={10} onChange={(e) => setName(e.target.value)} data-testid="career-name" /></label>
              <div className="row" style={{ marginTop: 6 }}>{(['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'] as Position[]).map((x) => <button key={x} className={`btn small ${pos === x ? 'gold' : 'ghost'}`} onClick={() => setPos(x)}>{POS_LABEL[x]}</button>)}</div>
            </div>
          )}
        </div>
        <div className="panel">
          <h2>所属球団・リーグ</h2>
          <div className="row">{TEAM_TEMPLATES.map((t, i) => <button key={i} className={`btn small ${tpl === i ? 'gold' : 'ghost'}`} onClick={() => setTpl(i)}>{t.city}{t.name}</button>)}</div>
          <div className="row" style={{ marginTop: 8 }}>{[10, 30, 60].map((n) => <button key={n} className={`btn small ${games === n ? 'gold' : 'ghost'}`} onClick={() => setGames(n)}>{n}試合</button>)}
            {[3, 6, 9].map((n) => <button key={n} className={`btn small ${innings === n ? 'gold' : 'ghost'}`} onClick={() => setInnings(n)}>{n}回</button>)}</div>
        </div>
        <button className="btn gold big" style={{ width: '100%' }} onClick={start} data-testid="career-start">キャリア開始</button>
      </div>
    </div>
  );
}

function CareerHeader() {
  const { data, mutate, toast } = useGame();
  const lg = data!.career!;
  const p = lg.players[lg.careerPlayerId!];
  const [detail, setDetail] = useState(false);
  const [practice, setPractice] = useState(false);
  const [retire, setRetire] = useState(false);
  if (!p) return null;
  const t = team(lg, lg.userTeamId);
  const practiced = lg.careerPracticeDay === lg.day && lg.phase !== 'offseason';
  const b = p.season.bat, pt = p.season.pit;
  return (
    <div className="panel" style={{ borderColor: 'var(--gold)' }} data-testid="career-header">
      <div className="row">
        <div className="grow">
          <h2 style={{ margin: 0 }}>{p.name}　<span className="small-t">{t.city}{t.name}・{p.isPitcher ? '投手' : POS_LABEL[p.pos]}・{p.age}歳・プロ{lg.history.length + 1}年目</span></h2>
          <div className="small-t">Lv{p.level}（次まで{xpToNext(p.level) - p.xp}）　ポイント <b className="gold-t">{p.points}</b>　総合 {rankLetter(overall(p))}　調子 {'★'.repeat(p.condition)}</div>
          <div className="small-t">今季：{p.isPitcher ? `${pt.G}試合 ${pt.W}勝${pt.L}敗 ${pt.SV}S 防御率${era(pt).toFixed(2)} ${ipStr(pt.OUTS)}回 ${pt.SO}K` : `${b.G}試合 打率${fmt3(avg(b))} ${b.HR}本 ${b.RBI}打点 ${b.SB}盗塁`}</div>
          {p.titles.length > 0 && <div className="small-t gold-t">タイトル：{p.titles.join('、')}</div>}
        </div>
      </div>
      <RatingBar label="疲労" value={p.fatigue} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn small" onClick={() => setDetail(true)} data-testid="career-detail">能力・強化</button>
        <button className="btn small" disabled={practiced} onClick={() => setPractice(true)} data-testid="career-practice">{practiced ? '本日の自主練習済み' : '自主練習'}</button>
        <button className="btn small red" onClick={() => setRetire(true)}>引退する</button>
      </div>
      {detail && <Modal title={p.name} onClose={() => setDetail(false)}><PlayerDetail p={p} colors={t.colors} editable onChange={(fn) => mutate((d) => fn(d.career!.players[p.id]))} /></Modal>}
      {practice && (
        <Modal title="自主練習（1日1回）" onClose={() => setPractice(false)}>
          <div className="grid3">{TRAINING_MENUS.filter((m) => m.forPitcher === 'both' || m.forPitcher === p.isPitcher).map((m) => (
            <button key={m.id} className="btn ghost" style={{ flexDirection: 'column', alignItems: 'flex-start' }} onClick={() => {
              let msg = '';
              mutate((d) => { const lgx = d.career!; const r = applyTraining(lgx.players[p.id], m.id, new Rng(Date.now() % 1e9), 0.8); lgx.careerPracticeDay = lgx.day; msg = `${m.name}：${r.changes.join('、')}${r.injured ? '（ケガをしてしまった…）' : ''}`; }, { immediate: true });
              toast(msg, 'info');
              setPractice(false);
            }}><b>{m.name}</b><span className="small-t muted">{m.desc}</span></button>
          ))}</div>
        </Modal>
      )}
      {retire && <Confirm danger title="現役引退" yesLabel="引退する" message={`${p.name}が現役を引退し、キャリアモードのデータ（このリーグ）を終了します。通算成績は「記録」の育成選手欄に残ります（育成選手の場合）。よろしいですか？`}
        onNo={() => setRetire(false)} onYes={() => {
          mutate((d) => {
            const lgx = d.career!;
            const cp = lgx.players[lgx.careerPlayerId!];
            const orig = d.league.players[cp.id];
            if (orig) { // carry career stats back to the original created player
              orig.career = structuredClone(cp.career);
              orig.titles = [...cp.titles];
              orig.retired = true;
            } else if (cp.isUserCreated) {
              const rp = structuredClone(cp); rp.retired = true; d.league.players[rp.id] = rp;
            }
            d.records.gameHistory.unshift({ date: new Date().toLocaleString('ja-JP'), mode: 'キャリア', away: cp.name, home: '', score: '', result: `引退（${lgx.history.length + 1}年目）` });
            d.career = undefined;
            if (d.suspended?.kind === 'career') d.suspended = undefined;
          }, { immediate: true });
          setRetire(false);
          toast('お疲れさまでした！', 'success');
        }} />}
    </div>
  );
}
