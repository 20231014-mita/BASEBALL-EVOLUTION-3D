import { useState } from 'react';
import { useGame } from '../store';
import { Logo, Modal, PlayerRow, Tabs, TopBar, Confirm } from '../common';
import { PlayerDetail } from '../PlayerDetail';
import { evaluateTrade, executeTrade, releasePlayer, signFreeAgent, team, userTeam, ROSTER_MAX } from '../../core/season';
import { autoLineup } from '../../core/generate';
import { FIELD_POSITIONS, POS_LABEL, type LineupSlot, type Position, type TeamLogo } from '../../core/types';
import { overall } from '../../core/development';
import { DIAMOND_POS, MiniCard, PlayerCard, teamRank } from '../cards';

type Tab = 'info' | 'roster' | 'order' | 'pitchers' | 'acquire';

export function TeamScreen({ onBack }: { onBack: () => void }) {
  const { data } = useGame();
  const lg = data!.league;
  const t = userTeam(lg);
  const [tab, setTab] = useState<Tab>('info');
  return (
    <div className="screen">
      <TopBar title={`チーム編成　${t.city}${t.name}`} onBack={onBack} />
      <Tabs tabs={[['info', 'チーム情報'], ['roster', '選手一覧'], ['order', '打順・守備'], ['pitchers', '投手陣'], ['acquire', '補強・トレード']]} value={tab} onChange={setTab} />
      <div className="scroll">
        {tab === 'info' && <TeamInfo />}
        {tab === 'roster' && <Roster />}
        {tab === 'order' && <Order />}
        {tab === 'pitchers' && <Pitchers />}
        {tab === 'acquire' && <Acquire />}
      </div>
    </div>
  );
}

function TeamInfo() {
  const { data, mutate } = useGame();
  const t = userTeam(data!.league);
  const setLogo = (l: Partial<TeamLogo>) => mutate((d) => { const tt = userTeam(d.league); tt.logo = { ...tt.logo, ...l }; });
  return (
    <div className="grid2">
      <div className="panel">
        <h2>チーム名</h2>
        <label className="f">本拠地<input type="text" maxLength={8} value={t.city} onChange={(e) => mutate((d) => { userTeam(d.league).city = e.target.value; })} data-testid="team-city" /></label>
        <label className="f" style={{ marginTop: 8 }}>チーム名<input type="text" maxLength={12} value={t.name} onChange={(e) => mutate((d) => { userTeam(d.league).name = e.target.value; })} data-testid="team-name" /></label>
        <label className="f" style={{ marginTop: 8 }}>略称（スコア表示）<input type="text" maxLength={4} value={t.short} onChange={(e) => mutate((d) => { userTeam(d.league).short = e.target.value || '自'; })} /></label>
      </div>
      <div className="panel">
        <h2>チームロゴ</h2>
        <div className="row" style={{ gap: 16 }}>
          <Logo logo={t.logo} size={96} />
          <div className="col grow">
            <div className="row">{(['circle', 'shield', 'diamond', 'star', 'hex'] as TeamLogo['shape'][]).map((s) => <button key={s} className={`btn small ${t.logo.shape === s ? 'gold' : 'ghost'}`} onClick={() => setLogo({ shape: s })}>{{ circle: '丸', shield: '盾', diamond: 'ひし形', star: '星', hex: '六角' }[s]}</button>)}</div>
            <label className="f">文字（3文字まで）<input type="text" maxLength={3} value={t.logo.text} onChange={(e) => setLogo({ text: e.target.value.toUpperCase() })} /></label>
            <div className="row"><label className="f">背景<input type="color" value={t.logo.bg} onChange={(e) => setLogo({ bg: e.target.value })} /></label><label className="f">文字色<input type="color" value={t.logo.fg} onChange={(e) => setLogo({ fg: e.target.value })} /></label></div>
          </div>
        </div>
      </div>
      <div className="panel">
        <h2>ユニフォーム</h2>
        <div className="row">
          <label className="f">メイン<input type="color" value={t.colors.primary} onChange={(e) => mutate((d) => { userTeam(d.league).colors.primary = e.target.value; })} /></label>
          <label className="f">帽子・袖<input type="color" value={t.colors.secondary} onChange={(e) => mutate((d) => { userTeam(d.league).colors.secondary = e.target.value; })} /></label>
          <label className="f">背番号<input type="color" value={t.colors.accent} onChange={(e) => mutate((d) => { userTeam(d.league).colors.accent = e.target.value; })} /></label>
          <UniformPreview c={t.colors} />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          {[['#f4f4f4', '#c8102e', '#c8102e'], ['#1d2a4d', '#9aa5b8', '#e6e9ef'], ['#111', '#f5c542', '#f5c542'], ['#f2f6fb', '#2e7d32', '#1b5e20'], ['#7b1fa2', '#ffffff', '#ffd54f']].map((c, i) => (
            <button key={i} className="btn small ghost" onClick={() => mutate((d) => { userTeam(d.league).colors = { primary: c[0], secondary: c[1], accent: c[2] }; })}>
              <span style={{ display: 'inline-block', width: 14, height: 14, background: c[0], border: '1px solid #888' }} /><span style={{ display: 'inline-block', width: 14, height: 14, background: c[1] }} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function UniformPreview({ c }: { c: { primary: string; secondary: string; accent: string } }) {
  return (
    <svg width="70" height="80" viewBox="0 0 70 80" aria-label="ユニフォームプレビュー">
      <path d="M15 10 L25 5 L45 5 L55 10 L68 25 L58 32 L52 26 L52 75 L18 75 L18 26 L12 32 L2 25 Z" fill={c.primary} stroke="#000" strokeOpacity=".3" />
      <path d="M2 25 L15 10 L18 26 L12 32 Z M68 25 L55 10 L52 26 L58 32 Z" fill={c.secondary} />
      <text x="35" y="52" textAnchor="middle" fontSize="22" fontWeight="900" fill={c.accent}>18</text>
    </svg>
  );
}

function Roster() {
  const { data, mutate, toast } = useGame();
  const lg = data!.league;
  const t = userTeam(lg);
  const [sel, setSel] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editNum, setEditNum] = useState('');
  const players = t.roster.map((id) => lg.players[id]).filter(Boolean);
  const p = sel ? lg.players[sel] : null;
  return (
    <>
      {(['投手', '野手'] as const).map((g) => (
        <div className="panel tablewrap" key={g}>
          <h2>{g}</h2>
          <table className="t"><thead><tr><th>選手</th><th>守</th><th>年</th><th>総合</th><th>今季</th></tr></thead>
            <tbody>{players.filter((x) => x.isPitcher === (g === '投手')).sort((a, b) => overall(b) - overall(a)).map((x) => <PlayerRow key={x.id} p={x} onClick={() => { setSel(x.id); setEditName(x.name); setEditNum(String(x.number)); }} />)}</tbody></table>
        </div>
      ))}
      {p && (
        <Modal title="選手詳細" onClose={() => setSel(null)}>
          <div className="row" style={{ marginBottom: 10 }}>
            <input type="text" value={editName} maxLength={12} onChange={(e) => setEditName(e.target.value)} style={{ flex: 1 }} aria-label="選手名" data-testid="edit-player-name" />
            <input type="number" value={editNum} min={0} max={99} onChange={(e) => setEditNum(e.target.value)} style={{ width: 70 }} aria-label="背番号" />
            <button className="btn small gold" onClick={() => {
              const n = Number(editNum);
              if (!editName.trim()) { toast('名前を入力してください', 'error'); return; }
              if (!Number.isInteger(n) || n < 0 || n > 99) { toast('背番号は0〜99です', 'error'); return; }
              if (t.roster.some((id) => id !== p.id && lg.players[id].number === n)) { toast(`背番号${n}は既に使われています`, 'error'); return; }
              mutate((d) => { const q = d.league.players[p.id]; q.name = editName.trim(); q.number = n; });
              toast('変更しました', 'success');
            }} data-testid="save-player">変更</button>
          </div>
          {!p.isPitcher && (
            <label className="f" style={{ marginBottom: 8 }}>主ポジション
              <select value={p.pos} onChange={(e) => mutate((d) => { d.league.players[p.id].pos = e.target.value as Position; })}>
                {(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'] as Position[]).map((x) => <option key={x} value={x}>{POS_LABEL[x]}</option>)}
              </select>
            </label>
          )}
          <PlayerDetail p={p} colors={t.colors} editable onChange={(fn) => mutate((d) => fn(d.league.players[p.id]))} />
        </Modal>
      )}
    </>
  );
}

function Order() {
  const { data, mutate, toast } = useGame();
  const lg = data!.league;
  const t = userTeam(lg);
  const [dh, setDh] = useState(true);
  const key = dh ? 'lineup' : 'lineupNoDH';
  const lineup = t[key];
  const inLineup = new Set(lineup.map((s) => s.playerId));
  const bench = t.roster.filter((id) => !inLineup.has(id) && (!lg.players[id].isPitcher || (!dh && false)) && !lg.players[id].isPitcher);
  const [swapIdx, setSwapIdx] = useState<number | null>(null);
  const update = (fn: (l: LineupSlot[]) => void) => mutate((d) => { const tt = userTeam(d.league); const l = tt[key].map((s) => ({ ...s })); fn(l); tt[key] = l; });
  const validate = (l: LineupSlot[]) => {
    const pos = l.map((s) => s.pos);
    const need: Position[] = dh ? [...FIELD_POSITIONS.filter((p) => p !== 'P'), 'DH'] : [...FIELD_POSITIONS];
    const missing = need.filter((p) => !pos.includes(p));
    return missing;
  };
  const missing = validate(lineup);
  const [view, setView] = useState<string | null>(null);
  const sp = lg.players[t.rotation[t.rotationIndex % Math.max(1, t.rotation.length)]];
  const onField = lineup.map((s, i) => ({ s, i, p: lg.players[s.playerId] })).filter((x) => x.p);
  const rank = teamRank([...onField.map((x) => overall(x.p)), ...(dh && sp ? [overall(sp)] : [])]);
  return (
    <div>
      <div className="row" style={{ marginBottom: 10 }}>
        <button className={`btn small ${dh ? 'gold' : 'ghost'}`} onClick={() => setDh(true)}>DHあり</button>
        <button className={`btn small ${!dh ? 'gold' : 'ghost'}`} onClick={() => setDh(false)}>DHなし（投手が打席）</button>
        <span className="grow" />
        <button className="btn small" onClick={() => { mutate((d) => autoLineup(userTeam(d.league), d.league.players)); toast('おまかせでオーダーを組みました', 'success'); }} data-testid="auto-lineup">おまかせ</button>
      </div>
      <div className="row" style={{ marginBottom: 6 }}>
        <span className="team-rank">チームランク <span className={`grade g-${rank[0]}`}>{rank}</span></span>
        <span className="muted small-t">選手をタップで詳細</span>
      </div>
      <div className="lineup-dia" data-testid="lineup-diamond">
        {onField.map(({ s, i, p }) => {
          const xy = DIAMOND_POS[s.pos] ?? DIAMOND_POS.DH;
          return <div key={i} className="mslot" style={{ left: `${xy.x}%`, top: `${xy.y}%` }}><MiniCard p={p} order={i + 1} pos={s.pos} colors={t.colors} onClick={() => setView(p.id)} /></div>;
        })}
        {dh && sp && <div className="mslot" style={{ left: `${DIAMOND_POS.P.x}%`, top: `${DIAMOND_POS.P.y}%` }}><MiniCard p={sp} pos="P" colors={t.colors} onClick={() => setView(sp.id)} /></div>}
      </div>
      {view && lg.players[view] && <Modal title="選手カード" onClose={() => setView(null)}><PlayerCard p={lg.players[view]} colors={t.colors} /></Modal>}
      {missing.length > 0 && <div className="panel" style={{ borderColor: 'var(--red)' }}>守備位置が不足しています：{missing.map((m) => POS_LABEL[m]).join('・')}（試合開始時は自動で修正されます）</div>}
      <div className="panel tablewrap">
        <table className="t"><thead><tr><th>打順</th><th>選手</th><th>守備</th><th>能力</th><th></th></tr></thead>
          <tbody>{lineup.map((s, i) => {
            const p = lg.players[s.playerId];
            return (
              <tr key={i} className={swapIdx === i ? 'me' : ''}>
                <td>{i + 1}</td>
                <td>{p?.name}</td>
                <td>{s.pos === 'P' ? '投' : (
                  <select value={s.pos} onChange={(e) => update((l) => { l[i].pos = e.target.value as Position; })}>
                    {(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', ...(dh ? ['DH'] : [])] as Position[]).map((x) => <option key={x} value={x}>{POS_LABEL[x]}</option>)}
                  </select>)}</td>
                <td className="small-t">ミ{Math.floor(p?.bat.contact ?? 0)} パ{Math.floor(p?.bat.power ?? 0)} 走{Math.floor(p?.bat.speed ?? 0)}</td>
                <td>
                  <button className="btn small ghost" disabled={i === 0} onClick={() => update((l) => { [l[i - 1], l[i]] = [l[i], l[i - 1]]; })} aria-label="上へ">▲</button>
                  <button className="btn small ghost" disabled={i === 8} onClick={() => update((l) => { [l[i + 1], l[i]] = [l[i], l[i + 1]]; })} aria-label="下へ">▼</button>
                  {s.pos !== 'P' && <button className="btn small ghost" onClick={() => setSwapIdx(i)}>入替</button>}
                </td>
              </tr>
            );
          })}</tbody></table>
      </div>
      {swapIdx !== null && (
        <Modal title="控え選手と入れ替え" onClose={() => setSwapIdx(null)}>
          <div className="col">
            {bench.map((id) => { const p = lg.players[id]; return <button key={id} className="btn small ghost" onClick={() => { update((l) => { l[swapIdx].playerId = id; }); setSwapIdx(null); }}>{p.name}（{POS_LABEL[p.pos]}）ミ{Math.floor(p.bat.contact)} パ{Math.floor(p.bat.power)} 守{Math.floor(p.bat.fielding)}</button>; })}
            {bench.length === 0 && <p className="muted">控え選手がいません</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Pitchers() {
  const { data, mutate } = useGame();
  const lg = data!.league;
  const t = userTeam(lg);
  const all = t.roster.filter((id) => lg.players[id].isPitcher);
  const others = all.filter((id) => !t.rotation.includes(id) && !t.bullpen.includes(id));
  const move = (list: 'rotation' | 'bullpen', i: number, d: number) => mutate((dd) => { const tt = userTeam(dd.league); const l = [...tt[list]]; const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; tt[list] = l; });
  const toOther = (id: string, to: 'rotation' | 'bullpen') => mutate((dd) => {
    const tt = userTeam(dd.league);
    tt.rotation = tt.rotation.filter((x) => x !== id);
    tt.bullpen = tt.bullpen.filter((x) => x !== id);
    if (to === 'rotation') { tt.rotation.push(id); dd.league.players[id].role = 'SP'; } else { tt.bullpen.unshift(id); dd.league.players[id].role = 'RP'; }
  });
  const row = (id: string, list: 'rotation' | 'bullpen', i: number) => {
    const p = lg.players[id];
    return (
      <tr key={id}><td>{list === 'rotation' ? `${i + 1}番手` : i === t.bullpen.length - 1 ? '抑え' : '中継ぎ'}</td><td>{p.name}</td><td className="small-t">{p.pit!.velocity}km 制{Math.floor(p.pit!.control)} ス{Math.floor(p.pit!.stamina)} 疲{Math.round(p.fatigue)}</td>
        <td><button className="btn small ghost" onClick={() => move(list, i, -1)}>▲</button><button className="btn small ghost" onClick={() => move(list, i, 1)}>▼</button>
          <button className="btn small ghost" onClick={() => toOther(id, list === 'rotation' ? 'bullpen' : 'rotation')}>{list === 'rotation' ? '→中継ぎ' : '→先発'}</button></td></tr>
    );
  };
  return (
    <div>
      <div className="panel tablewrap"><h2>先発ローテーション（次回：{t.rotation.length ? lg.players[t.rotation[t.rotationIndex % t.rotation.length]]?.name : '-'}）</h2>
        <table className="t"><tbody>{t.rotation.map((id, i) => row(id, 'rotation', i))}</tbody></table></div>
      <div className="panel tablewrap"><h2>リリーフ（最下段が抑え）</h2>
        <table className="t"><tbody>{t.bullpen.map((id, i) => row(id, 'bullpen', i))}</tbody></table></div>
      {others.length > 0 && <div className="panel"><h2>未登録の投手</h2>{others.map((id) => <div key={id} className="row"><span className="grow">{lg.players[id].name}</span><button className="btn small ghost" onClick={() => toOther(id, 'bullpen')}>中継ぎへ</button></div>)}</div>}
    </div>
  );
}

function Acquire() {
  const { data, mutate, toast } = useGame();
  const lg = data!.league;
  const mine = userTeam(lg);
  const [other, setOther] = useState(lg.teams.find((x) => !x.isUser)!.id);
  const [give, setGive] = useState<string[]>([]);
  const [get, setGet] = useState<string[]>([]);
  const [rel, setRel] = useState<string | null>(null);
  const [scout, setScout] = useState<string | null>(null);
  const ev = give.length && get.length ? evaluateTrade(lg, give, get) : null;
  const ot = team(lg, other);
  const toggle = (arr: string[], set: (v: string[]) => void, id: string) => set(arr.includes(id) ? arr.filter((x) => x !== id) : arr.length < 3 ? [...arr, id] : arr);
  return (
    <div>
      <div className="panel">
        <h2>フリーエージェント／スカウト（登録 {mine.roster.length}/{ROSTER_MAX}人）</h2>
        <div className="tablewrap"><table className="t"><thead><tr><th>選手</th><th>守</th><th>年</th><th>総合</th><th></th></tr></thead>
          <tbody>{lg.freeAgents.map((id) => lg.players[id]).filter(Boolean).map((p) => (
            <tr key={p.id}><td>{p.name}</td><td>{p.isPitcher ? '投' : POS_LABEL[p.pos]}</td><td>{p.age}</td><td>{overall(p)}</td>
              <td><button className="btn small ghost" onClick={() => setScout(p.id)}>スカウト</button><button className="btn small gold" onClick={() => mutate((d) => { const e = signFreeAgent(d.league, p.id); toast(e ?? `${p.name}を獲得しました`, e ? 'error' : 'success'); })}>獲得</button></td></tr>
          ))}</tbody></table></div>
      </div>
      <div className="panel">
        <h2>トレード</h2>
        <div className="row" style={{ marginBottom: 8 }}>{lg.teams.filter((x) => !x.isUser).map((x) => <button key={x.id} className={`btn small ${x.id === other ? 'gold' : 'ghost'}`} onClick={() => { setOther(x.id); setGet([]); }}>{x.short}</button>)}</div>
        <div className="grid2">
          <div><div className="muted small-t">放出（最大3人）</div>
            <div style={{ maxHeight: 260, overflow: 'auto' }}>{mine.roster.map((id) => lg.players[id]).sort((a, b) => overall(b) - overall(a)).map((p) => <div key={p.id} className="row small-t"><label className="row grow"><input type="checkbox" checked={give.includes(p.id)} onChange={() => toggle(give, setGive, p.id)} />{p.name} {p.isPitcher ? '投' : POS_LABEL[p.pos]} {overall(p)}</label></div>)}</div></div>
          <div><div className="muted small-t">獲得（最大3人）</div>
            <div style={{ maxHeight: 260, overflow: 'auto' }}>{ot.roster.map((id) => lg.players[id]).sort((a, b) => overall(b) - overall(a)).map((p) => <div key={p.id} className="row small-t"><label className="row grow"><input type="checkbox" checked={get.includes(p.id)} onChange={() => toggle(get, setGet, p.id)} />{p.name} {p.isPitcher ? '投' : POS_LABEL[p.pos]} {overall(p)} ({p.age})</label></div>)}</div></div>
        </div>
        {ev && <p className={ev.accept ? 'gold-t' : 'muted'}>{ev.accept ? '相手球団：「この条件なら受けましょう」' : `相手球団：「釣り合いませんね」（価値差 ${Math.round(-ev.diff)}）`}</p>}
        <button className="btn gold" disabled={!ev?.accept || mine.roster.length - give.length + get.length > ROSTER_MAX} onClick={() => mutate((d) => { if (executeTrade(d.league, other, give, get)) { toast('トレード成立！', 'success'); setGive([]); setGet([]); } })}>トレードを申し込む</button>
      </div>
      <div className="panel">
        <h2>自由契約</h2>
        <select value={rel ?? ''} onChange={(e) => setRel(e.target.value || null)}><option value="">選手を選択</option>{mine.roster.map((id) => <option key={id} value={id}>{lg.players[id].name}</option>)}</select>
        <button className="btn red small" disabled={!rel} onClick={() => setRel(rel)} style={{ marginLeft: 8 }} data-testid="release">自由契約にする</button>
      </div>
      {rel && <ReleaseConfirm id={rel} onDone={() => setRel(null)} />}
      {scout && <Modal title="スカウトレポート" onClose={() => setScout(null)}><PlayerDetail p={lg.players[scout]} /><p className="muted small-t">潜在能力：{lg.players[scout].potential >= 80 ? 'A（大器）' : lg.players[scout].potential >= 65 ? 'B（有望）' : lg.players[scout].potential >= 50 ? 'C（普通）' : 'D'}</p></Modal>}
    </div>
  );
}

function ReleaseConfirm({ id, onDone }: { id: string; onDone: () => void }) {
  const { data, mutate, toast } = useGame();
  const p = data!.league.players[id];
  return <Confirm danger title="自由契約" message={`${p.name}を自由契約にします。よろしいですか？`} onNo={onDone} onYes={() => { mutate((d) => { const e = releasePlayer(d.league, id); toast(e ?? '自由契約にしました', e ? 'error' : 'info'); }); onDone(); }} />;
}
