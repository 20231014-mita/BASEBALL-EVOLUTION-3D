import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { SaveData } from '../../save/db';
import { useGame } from '../store';
import { Confirm, Logo, Tabs, TopBar } from '../common';
import { MatchScreen } from '../MatchScreen';
import {
  type League, type ScheduledGame, createLeagueMatch, endDay, leaders, makeSchedule, recordGame, runDraft, simGame, simulateOthers,
  standings, startNextSeason, team, teamName, todaysGames, userGameToday, seasonAwards,
} from '../../core/season';
import { Rng } from '../../core/rng';
import type { MatchState } from '../../core/match';
import { DIFFICULTY_LABEL, POS_LABEL, type Difficulty, avg, era, fmt3, ipStr } from '../../core/types';
import { overall } from '../../core/development';
import { announceUnlocks, recordResult } from '../flow';

/** Which league the season UI operates on (main league or the career-mode league). */
const CareerCtx = createContext(false);
const pickLg = (d: SaveData, career: boolean): League => (career ? d.career! : d.league);
function useCareer() { return useContext(CareerCtx); }

type Tab = 'home' | 'schedule' | 'standings' | 'leaders' | 'team' | 'history' | 'settings';

export function SeasonScreen({ onBack, manager, career = false, extraTabs, header }: { onBack: () => void; manager: boolean; career?: boolean; extraTabs?: ReactNode; header?: ReactNode }) {
  const { data, mutate, toast } = useGame();
  const lg = pickLg(data!, career);
  const [tab, setTab] = useState<Tab>('home');
  const [playing, setPlaying] = useState<{ st: MatchState; gameId: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const susKind = career ? 'career' : manager ? 'manager' : 'season';
  const sus = data!.suspended && (career ? data!.suspended.kind === 'career' : (data!.suspended.kind === 'season' || data!.suspended.kind === 'manager')) ? data!.suspended : undefined;

  const today = userGameToday(lg);
  const rng = () => new Rng(Math.floor(Math.random() * 1e9));

  const finishDay = async (lgx: League) => {
    const r = rng();
    await simulateOthers(lgx, r);
    endDay(lgx, r);
  };

  const simDays = async (n: number | 'end') => {
    setBusy('シミュレーション中…');
    let count = 0;
    const startPhase = lg.phase;
    try {
      while ((n === 'end' ? lg.phase !== 'offseason' : count < n) && lg.phase !== 'offseason') {
        const r = rng();
        const ug = userGameToday(lg);
        if (ug) await simGame(lg, ug, r);
        await simulateOthers(lg, r);
        endDay(lg, r);
        count++;
        if (count % 3 === 0) { setBusy(`シミュレーション中… ${lg.day}日目`); await new Promise((res) => setTimeout(res, 0)); }
        if (n === 'end' && startPhase === 'regular' && lg.phase !== 'regular') break;
        if (count > 400) break;
      }
    } finally {
      mutate(() => {}, { immediate: true });
      setBusy(null);
    }
  };

  const play = (g: ScheduledGame) => {
    const st = createLeagueMatch(lg, g, career ? 'cpu' : manager ? 'manager' : 'human');
    setPlaying({ st, gameId: g.id });
  };

  if (playing) {
    const g = lg.schedule.find((x) => x.id === playing.gameId);
    const userSide = playing.st.away.teamId === lg.userTeamId ? 'away' : 'home';
    return <MatchScreen state={playing.st} title={`${lg.year}年 ${g?.stage === 'regular' ? `第${(g?.day ?? 0) + 1}戦` : g?.stage === 'semi' ? 'プレーオフ' : '優勝決定戦'}`} allowQuit={false}
      onAutosave={(s) => mutate((d) => { d.suspended = { kind: susKind, state: s, gameId: playing.gameId, savedAt: Date.now() }; })}
      onExit={async (r) => {
        if (r.suspended || !r.finished) {
          mutate((d) => { d.suspended = { kind: susKind, state: r.state, gameId: playing.gameId, savedAt: Date.now() }; }, { immediate: true });
          setPlaying(null);
          return;
        }
        setPlaying(null);
        setBusy('結果を記録中…');
        const gg = lg.schedule.find((x) => x.id === playing.gameId);
        if (gg && !gg.result) {
          recordGame(lg, gg, r.state, rng());
          await finishDay(lg);
        }
        mutate((d) => { d.suspended = undefined; announceUnlocks(recordResult(d, r.state, career ? 'キャリア' : manager ? '監督' : 'シーズン', userSide), toast); }, { immediate: true });
        setBusy(null);
        if (lg.phase === 'offseason') toast('シーズン終了！ オフシーズンへ', 'success');
      }} />;
  }

  return (
    <CareerCtx.Provider value={career}>
    <div className="screen">
      <TopBar title={`${career ? 'キャリア' : manager ? '監督モード' : 'シーズン'}　${lg.year}年`} onBack={onBack} />
      <Tabs tabs={[['home', 'ホーム'], ['schedule', '日程'], ['standings', '順位表'], ['leaders', '個人成績'], ['team', 'チーム成績'], ['history', 'タイトル/歴代'], ['settings', 'リーグ設定']]} value={tab} onChange={setTab} />
      <div className="scroll">
        {busy && <div className="panel center"><div className="spinner" style={{ margin: '0 auto 8px' }} />{busy}</div>}
        {!busy && tab === 'home' && (
          <>
            {header}
            {sus && (
              <div className="panel" style={{ borderColor: 'var(--gold)' }}>
                <div className="row"><div className="grow">中断した試合：{sus.state.away.short} {sus.state.score.away}-{sus.state.score.home} {sus.state.home.short}（{sus.state.inning}回）</div>
                  <button className="btn gold" data-testid="resume-season" onClick={() => setPlaying({ st: sus.state, gameId: sus.gameId! })}>再開</button></div>
              </div>
            )}
            <div className="panel">
              <h2>{lg.phase === 'regular' ? `レギュラーシーズン ${lg.day + 1}日目 / ${lg.gamesPerTeam}` : lg.phase === 'semi' ? 'プレーオフ（2位 vs 3位）' : lg.phase === 'final' ? '優勝決定戦' : 'オフシーズン'}</h2>
              {lg.semi && lg.phase === 'semi' && <p>{teamName(lg, lg.semi.a)} {lg.semi.winsA} - {lg.semi.winsB} {teamName(lg, lg.semi.b)}（2勝で勝ち抜け）</p>}
              {lg.final && lg.phase === 'final' && <p>{teamName(lg, lg.final.a)} {lg.final.winsA}(+{lg.final.advA ?? 0}) - {lg.final.winsB} {teamName(lg, lg.final.b)}（3勝で優勝・1位に1勝のアドバンテージ）</p>}
              {lg.phase !== 'offseason' && (today ? (
                <div>
                  <div className="row" style={{ justifyContent: 'center', gap: 16, margin: '10px 0' }}>
                    <Logo logo={team(lg, today.away).logo} size={56} /><b>{team(lg, today.away).short}</b>
                    <span className="muted">@</span>
                    <b>{team(lg, today.home).short}</b><Logo logo={team(lg, today.home).logo} size={56} />
                  </div>
                  <div className="row">
                    <button className="btn gold grow" disabled={!!sus} onClick={() => play(today)} data-testid="play-game">{career ? '試合に出場' : manager ? '采配して試合開始' : '試合開始（プレー）'}</button>
                    <button className="btn grow" disabled={!!sus} onClick={() => simDays(1)} data-testid="sim-day">この試合をシミュレート</button>
                  </div>
                </div>
              ) : (
                <div className="row">
                  <span className="grow muted">今日は自チームの試合がありません</span>
                  <button className="btn" onClick={async () => { setBusy('進行中…'); await finishDay(lg); mutate(() => {}, { immediate: true }); setBusy(null); }}>次の日へ</button>
                </div>
              ))}
              {lg.phase !== 'offseason' && (
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn ghost small" disabled={!!sus} onClick={() => simDays(7)}>1週間シミュレート</button>
                  <button className="btn ghost small" disabled={!!sus} onClick={() => simDays('end')} data-testid="sim-end">{lg.phase === 'regular' ? 'シーズン終了までシミュレート' : 'プレーオフ終了までシミュレート'}</button>
                </div>
              )}
            </div>
            {lg.phase === 'offseason' && <Offseason />}
            <MiniStandings lg={lg} />
            <div className="panel">
              <h2>ニュース</h2>
              <div className="logcol">{lg.news.slice(0, 20).map((n, i) => <div key={i}>{n}</div>)}{lg.news.length === 0 && <div className="muted">まだニュースはありません</div>}</div>
            </div>
          </>
        )}
        {!busy && tab === 'schedule' && <Schedule lg={lg} />}
        {!busy && tab === 'standings' && <FullStandings lg={lg} />}
        {!busy && tab === 'leaders' && <Leaders lg={lg} />}
        {!busy && tab === 'team' && <TeamStats lg={lg} />}
        {!busy && tab === 'history' && <History lg={lg} />}
        {!busy && tab === 'settings' && <LeagueSettings />}
        {extraTabs}
      </div>
    </div>
    </CareerCtx.Provider>
  );
}

function MiniStandings({ lg }: { lg: League }) {
  const st = standings(lg);
  return (
    <div className="panel">
      <h2>順位</h2>
      <table className="t"><thead><tr><th>チーム</th><th>勝</th><th>敗</th><th>分</th><th>差</th></tr></thead>
        <tbody>{st.map((r, i) => <tr key={r.teamId} className={r.teamId === lg.userTeamId ? 'me' : ''}><td>{i + 1}. {teamName(lg, r.teamId)}</td><td>{r.w}</td><td>{r.l}</td><td>{r.t}</td><td>{i === 0 ? '-' : r.gb.toFixed(1)}</td></tr>)}</tbody></table>
    </div>
  );
}

function FullStandings({ lg }: { lg: League }) {
  const st = standings(lg);
  return (
    <div className="panel tablewrap">
      <table className="t"><thead><tr><th>チーム</th><th>試合</th><th>勝</th><th>敗</th><th>分</th><th>勝率</th><th>差</th><th>得点</th><th>失点</th><th>連続</th></tr></thead>
        <tbody>{st.map((r, i) => <tr key={r.teamId} className={r.teamId === lg.userTeamId ? 'me' : ''}><td>{i + 1}. {teamName(lg, r.teamId)}</td><td>{r.w + r.l + r.t}</td><td>{r.w}</td><td>{r.l}</td><td>{r.t}</td><td>{fmt3(r.pct)}</td><td>{i === 0 ? '-' : r.gb.toFixed(1)}</td><td>{r.rs}</td><td>{r.ra}</td><td>{r.streak}</td></tr>)}</tbody></table>
    </div>
  );
}

function Schedule({ lg }: { lg: League }) {
  const games = lg.schedule.filter((g) => g.away === lg.userTeamId || g.home === lg.userTeamId);
  return (
    <div className="panel tablewrap">
      <table className="t"><thead><tr><th>日</th><th>対戦</th><th>結果</th></tr></thead>
        <tbody>{games.map((g) => {
          const home = g.home === lg.userTeamId;
          const opp = teamName(lg, home ? g.away : g.home);
          const res = g.result ? (() => { const my = home ? g.result.home : g.result.away; const op = home ? g.result.away : g.result.home; return `${my > op ? '○' : my < op ? '●' : '△'} ${my}-${op}`; })() : '';
          return <tr key={g.id} className={g.day === lg.day && !g.result ? 'me' : ''}><td>{g.stage === 'regular' ? g.day + 1 : g.stage === 'semi' ? 'PO' : '決'}</td><td>{home ? 'vs' : '@'} {opp}</td><td>{res}</td></tr>;
        })}</tbody></table>
      <p className="muted small-t">本日のリーグ戦：{todaysGames(lg).length}試合</p>
    </div>
  );
}

function Leaders({ lg }: { lg: League }) {
  const cats: [string, string, (v: number) => string][] = [
    ['AVG', '打率', (v) => fmt3(v)], ['HR', '本塁打', (v) => String(v)], ['RBI', '打点', (v) => String(v)], ['H', '安打', (v) => String(v)], ['SB', '盗塁', (v) => String(v)],
    ['ERA', '防御率', (v) => v.toFixed(2)], ['W', '勝利', (v) => String(v)], ['SO', '奪三振', (v) => String(v)], ['SV', 'セーブ', (v) => String(v)],
  ];
  return (
    <div className="grid2">
      {cats.map(([k, l, f]) => (
        <div className="panel" key={k}>
          <h2>{l}</h2>
          <table className="t"><tbody>{leaders(lg, k, 5).map((r, i) => <tr key={r.p.id} className={r.teamId === lg.userTeamId ? 'me' : ''}><td>{i + 1}. {r.p.name} <span className="muted small-t">{r.teamId ? team(lg, r.teamId).short : ''}</span></td><td>{f(r.v)}</td></tr>)}</tbody></table>
        </div>
      ))}
    </div>
  );
}

function TeamStats({ lg }: { lg: League }) {
  const [tid, setTid] = useState(lg.userTeamId);
  const t = team(lg, tid);
  const ps = t.roster.map((id) => lg.players[id]).filter(Boolean);
  return (
    <div>
      <div className="row" style={{ marginBottom: 10 }}>{lg.teams.map((x) => <button key={x.id} className={`btn small ${x.id === tid ? 'gold' : 'ghost'}`} onClick={() => setTid(x.id)}>{x.short}</button>)}</div>
      <div className="panel tablewrap"><h2>打撃成績</h2>
        <table className="t"><thead><tr><th>選手</th><th>守</th><th>試</th><th>打数</th><th>安打</th><th>本</th><th>点</th><th>盗</th><th>率</th></tr></thead>
          <tbody>{ps.filter((p) => !p.isPitcher).sort((a, b) => b.season.bat.PA - a.season.bat.PA).map((p) => <tr key={p.id}><td>{p.name}</td><td>{POS_LABEL[p.pos]}</td><td>{p.season.bat.G}</td><td>{p.season.bat.AB}</td><td>{p.season.bat.H}</td><td>{p.season.bat.HR}</td><td>{p.season.bat.RBI}</td><td>{p.season.bat.SB}</td><td>{fmt3(avg(p.season.bat))}</td></tr>)}</tbody></table>
      </div>
      <div className="panel tablewrap"><h2>投手成績</h2>
        <table className="t"><thead><tr><th>選手</th><th>試</th><th>勝</th><th>敗</th><th>S</th><th>回</th><th>K</th><th>防</th></tr></thead>
          <tbody>{ps.filter((p) => p.isPitcher).sort((a, b) => b.season.pit.OUTS - a.season.pit.OUTS).map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.season.pit.G}</td><td>{p.season.pit.W}</td><td>{p.season.pit.L}</td><td>{p.season.pit.SV}</td><td>{ipStr(p.season.pit.OUTS)}</td><td>{p.season.pit.SO}</td><td>{era(p.season.pit).toFixed(2)}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}

function History({ lg }: { lg: League }) {
  return (
    <div>
      {lg.history.length === 0 && <div className="panel muted">シーズンを終えるとここにタイトル獲得者と優勝チームが記録されます。</div>}
      {[...lg.history].reverse().map((h) => (
        <div className="panel" key={h.year}>
          <h2>{h.year}年　日本一：{teamName(lg, h.champion)}　リーグ優勝：{teamName(lg, h.pennant)}</h2>
          <div className="row">{h.awards.map((a) => <span key={a.title} className="chip gold">{a.title}：{a.name} {a.value}</span>)}</div>
        </div>
      ))}
    </div>
  );
}

function Offseason() {
  const { data, mutate, toast } = useGame();
  const career = useCareer();
  const lg = pickLg(data!, career);
  const [picks, setPicks] = useState<string[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [confirmNext, setConfirmNext] = useState(false);
  const awards = useMemo(() => lg.history[lg.history.length - 1]?.awards ?? seasonAwards(lg), [lg]);
  return (
    <>
      <div className="panel">
        <h2>{lg.year}年 シーズン表彰</h2>
        <p>日本一：<b className="gold-t">{lg.champion ? teamName(lg, lg.champion) : '-'}</b></p>
        <div className="row">{awards.map((a) => <span key={a.title} className="chip gold">{a.title}：{a.name} {a.value}</span>)}</div>
      </div>
      {lg.draftPool.length > 0 ? (
        <div className="panel">
          <h2>新人ドラフト（最大3名を指名）</h2>
          <div className="tablewrap"><table className="t"><thead><tr><th>選手</th><th>守</th><th>年齢</th><th>総合</th><th>潜在</th><th></th></tr></thead>
            <tbody>{lg.draftPool.map((p) => {
              const on = picks.includes(p.id);
              return <tr key={p.id} className={on ? 'me' : ''}><td>{p.name}</td><td>{p.isPitcher ? `投(${p.pit!.velocity}km)` : POS_LABEL[p.pos]}</td><td>{p.age}</td><td>{overall(p)}</td><td>{p.potential >= 80 ? 'A' : p.potential >= 65 ? 'B' : p.potential >= 50 ? 'C' : 'D'}</td>
                <td><button className={`btn small ${on ? 'gold' : 'ghost'}`} onClick={() => setPicks(on ? picks.filter((x) => x !== p.id) : picks.length < 3 ? [...picks, p.id] : picks)}>{on ? `${picks.indexOf(p.id) + 1}位指名` : '指名'}</button></td></tr>;
            })}</tbody></table></div>
          <button className="btn gold" style={{ marginTop: 10 }} onClick={() => mutate((d) => { const l = runDraft(pickLg(d, career), picks, new Rng(Date.now() % 1e9)); setLog(l); toast('ドラフト会議が終了しました', 'success'); }, { immediate: true })} data-testid="run-draft">ドラフト会議を開始</button>
        </div>
      ) : (
        <div className="panel">
          {log.length > 0 && <div className="logcol" style={{ marginBottom: 10 }}>{log.map((l, i) => <div key={i}>{l}</div>)}</div>}
          <p className="muted small-t">「チーム編成」でトレードやFA獲得、オーダー変更ができます。準備ができたら次のシーズンへ進みましょう（加齢・引退・成長が反映されます）。</p>
          <button className="btn gold" onClick={() => setConfirmNext(true)} data-testid="next-season">{lg.year + 1}年シーズンへ</button>
        </div>
      )}
      {confirmNext && <Confirm title="次のシーズンへ" message="選手の加齢・成長・引退が反映され、新しい日程が作成されます。" onNo={() => setConfirmNext(false)}
        onYes={() => { mutate((d) => { const notes = startNextSeason(pickLg(d, career), new Rng(Date.now() % 1e9)); pickLg(d, career).news.unshift(...notes.slice(0, 20)); }, { immediate: true }); setConfirmNext(false); toast('新シーズン開幕！', 'success'); }} />}
    </>
  );
}

function LeagueSettings() {
  const { data, mutate, toast } = useGame();
  const career = useCareer();
  const lg = pickLg(data!, career);
  const canChange = lg.day === 0 && lg.phase === 'regular' && !lg.schedule.some((g) => g.result);
  const [confirmReset, setConfirmReset] = useState(false);
  return (
    <div className="panel">
      <h2>リーグ設定</h2>
      {!canChange && <p className="muted small-t">試合数・イニングは開幕前（シーズン開始時）のみ変更できます。</p>}
      <div className="f">年間試合数（1チームあたり）</div>
      <div className="row">{[10, 30, 60, 120].map((n) => <button key={n} disabled={!canChange} className={`btn small ${lg.gamesPerTeam === n ? 'gold' : 'ghost'}`} onClick={() => mutate((d) => { pickLg(d, career).gamesPerTeam = n; pickLg(d, career).schedule = makeSchedule(pickLg(d, career), new Rng(1)); })}>{n}試合</button>)}</div>
      <div className="f" style={{ marginTop: 8 }}>イニング数</div>
      <div className="row">{[3, 6, 9].map((n) => <button key={n} disabled={!canChange} className={`btn small ${lg.settings.innings === n ? 'gold' : 'ghost'}`} onClick={() => mutate((d) => { pickLg(d, career).settings.innings = n; })}>{n}回</button>)}</div>
      <div className="f" style={{ marginTop: 8 }}>CPUの強さ</div>
      <div className="row">{([1, 2, 3, 4, 5] as Difficulty[]).map((n) => <button key={n} className={`btn small ${lg.settings.difficulty === n ? 'gold' : 'ghost'}`} onClick={() => mutate((d) => { pickLg(d, career).settings.difficulty = n; })}>{DIFFICULTY_LABEL[n]}</button>)}</div>
      <label className="row small-t" style={{ marginTop: 8 }}><input type="checkbox" checked={lg.settings.dh} onChange={(e) => mutate((d) => { pickLg(d, career).settings.dh = e.target.checked; })} /> DH制を採用</label>
      <hr style={{ borderColor: 'var(--line)', margin: '14px 0' }} />
      <button className="btn red small" onClick={() => setConfirmReset(true)}>今シーズンの日程をやり直す</button>
      {confirmReset && <Confirm danger title="日程のリセット" message="今シーズンの試合結果と成績をすべて消去し、開幕日からやり直します。選手の能力・チーム編成は維持されます。" onNo={() => setConfirmReset(false)}
        onYes={() => { mutate((d) => {
          const l = pickLg(d, career);
          for (const p of Object.values(l.players)) { p.season = { bat: { ...p.season.bat, ...Object.fromEntries(Object.keys(p.season.bat).map((k) => [k, 0])) }, pit: { ...p.season.pit, ...Object.fromEntries(Object.keys(p.season.pit).map((k) => [k, 0])) } }; }
          l.day = 0; l.phase = 'regular'; l.semi = undefined; l.final = undefined; l.champion = undefined; l.schedule = makeSchedule(l, new Rng(2));
          d.suspended = undefined;
        }, { immediate: true }); setConfirmReset(false); toast('日程をリセットしました'); }} />}
    </div>
  );
}
