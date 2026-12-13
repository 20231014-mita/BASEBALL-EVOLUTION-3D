import { useGame } from '../store';
import { ACHIEVEMENTS } from '../../core/achievements';
import { advice, cellName, isZoneCell, summarize } from '../../core/analysis';
import { achievementsOf, analysisOf } from '../flow';

/** 5x5 location grid (inner 3x3 = strike zone). Single-hue scale: stronger gold = higher rate. */
function Heatmap({ label, num, den, testid }: { label: string; num: number[]; den: number[]; testid: string }) {
  return (
    <figure className="heat" data-testid={testid}>
      <figcaption className="small-t">{label}</figcaption>
      <div className="heat-grid" role="table" aria-label={label}>
        {den.map((d, i) => {
          const rate = d >= 3 ? num[i] / d : null;
          const tip = `${cellName(i)}${isZoneCell(i) ? '（ストライクゾーン）' : '（ボール球）'}：${rate === null ? 'データ不足' : `${Math.round(rate * 100)}%（${num[i]}/${d}）`}`;
          return (
            <div key={i} role="cell" title={tip} aria-label={tip} className={`heat-cell ${isZoneCell(i) ? 'zone' : ''}`}
              style={{ background: rate === null ? 'rgba(255,255,255,.04)' : `rgba(245,197,66,${(0.1 + 0.8 * rate).toFixed(2)})` }}>
              {rate !== null && <span>{Math.round(rate * 100)}</span>}
            </div>
          );
        })}
      </div>
    </figure>
  );
}
import { TopBar } from '../common';
import { userTeam } from '../../core/season';
import { avg, era, fmt3, ipStr } from '../../core/types';

const pctOrDash = (v: number | null) => (v === null ? '—（データ不足）' : `${Math.round(v * 100)}%`);

export function RecordsScreen({ onBack }: { onBack: () => void }) {
  const { data, mutate } = useGame();
  const d = data!;
  const un = achievementsOf(d);
  const an = analysisOf(d);
  const sm = summarize(an);
  const r = d.records;
  const lg = d.league;
  const t = userTeam(lg);
  const mine = Object.values(lg.players).filter((p) => p.isUserCreated);
  const hrs = Math.floor(d.playSeconds / 3600);
  const mins = Math.floor((d.playSeconds % 3600) / 60);
  const pct = r.wins + r.losses ? r.wins / (r.wins + r.losses) : 0;
  return (
    <div className="screen">
      <TopBar title="記録" onBack={onBack} />
      <div className="scroll">
        <div className="grid2">
          <div className="panel" data-testid="records-total">
            <h2>通算</h2>
            <p>試合 {r.totalGames}　{r.wins}勝 {r.losses}敗 {r.ties}分（勝率 {fmt3(pct)}）</p>
            <p>プレー時間 {hrs}時間{mins}分</p>
            <p>ホームラン競争 最多 {r.derbyBestHR}本{r.derbyBestName && `（${r.derbyBestName}）`}　最長弾 {r.longestHR}m{r.longestHRName && `（${r.longestHRName}）`}</p>
          </div>
          <div className="panel">
            <h2>{t.city}{t.name} の歴代</h2>
            {lg.history.length === 0 && <p className="muted small-t">シーズンを終えると記録されます</p>}
            {lg.history.map((h) => {
              const s = h.standings.find((x) => x.teamId === t.id);
              const rank = [...h.standings].sort((a, b) => (b.w - b.l) - (a.w - a.l)).findIndex((x) => x.teamId === t.id) + 1;
              return <div key={h.year} className="small-t">{h.year}年　{s ? `${s.w}勝${s.l}敗${s.t}分` : ''}　{rank}位{h.champion === t.id ? '　🏆日本一' : ''}</div>;
            })}
          </div>
        </div>
        {mine.length > 0 && (
          <div className="panel tablewrap">
            <h2>育成した選手</h2>
            <table className="t"><thead><tr><th>選手</th><th>年齢</th><th>Lv</th><th>通算</th><th>タイトル</th></tr></thead>
              <tbody>{mine.map((p) => <tr key={p.id}><td>{p.name}{p.retired ? '（引退）' : ''}</td><td>{p.age}</td><td>{p.level}</td>
                <td>{p.isPitcher ? `${p.career.pit.W + p.season.pit.W}勝 ${ipStr(p.career.pit.OUTS + p.season.pit.OUTS)}回 防${era({ ...p.career.pit, ER: p.career.pit.ER + p.season.pit.ER, OUTS: p.career.pit.OUTS + p.season.pit.OUTS }).toFixed(2)}`
                  : `${p.career.bat.H + p.season.bat.H}安打 ${p.career.bat.HR + p.season.bat.HR}本 打率${fmt3(avg({ ...p.career.bat, H: p.career.bat.H + p.season.bat.H, AB: p.career.bat.AB + p.season.bat.AB }))}`}</td>
                <td className="small-t">{p.titles.join('、') || '-'}</td></tr>)}</tbody></table>
          </div>
        )}
        <div className="grid2">
          <div className="panel" data-testid="achievements">
            <h2>実績・称号（{Object.keys(un).length}/{ACHIEVEMENTS.length}）</h2>
            <p className="muted small-t">解除した実績の称号をホーム画面に表示できます。</p>
            <div className="ach-list">
              {ACHIEVEMENTS.map((a) => {
                const got = un[a.id];
                return (
                  <div key={a.id} className={`ach ${got ? 'got' : ''}`} data-testid={`ach-${a.id}`}>
                    <div><b>{got ? '🏅' : '🔒'} {a.name}</b> <span className="muted small-t">{a.desc}</span></div>
                    <div className="small-t">称号「{a.title}」{got && <> ・ {new Date(got).toLocaleDateString('ja-JP')}
                      <button className={`btn small ${d.ext?.title === a.id ? 'gold' : 'ghost'}`} style={{ marginLeft: 6 }}
                        onClick={() => mutate((x) => { x.ext = { ...x.ext, title: x.ext?.title === a.id ? undefined : a.id }; })}>{d.ext?.title === a.id ? '表示中' : '表示する'}</button></>}</div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="panel" data-testid="analysis">
            <h2>データ分析</h2>
            <p className="muted small-t">自分で打った・投げた{an.games}試合のコース別データ（中央の3×3がストライクゾーン、捕手側から見た図）。数値は％、マスに触れると詳細。判定は固定の基準による簡易分析です。</p>
            <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
              <Heatmap label="打撃：コース別スイング率" num={an.bat.swung} den={an.bat.seen} testid="heat-bat" />
              <Heatmap label="投球：コース別 被スイング率" num={an.pit.swung} den={an.pit.thrown} testid="heat-pit" />
            </div>
            <table className="t small-t" style={{ marginTop: 8 }}><tbody>
              <tr><td>ボール球スイング率</td><td>{pctOrDash(sm.chase)}</td><td>ゾーン内スイング率</td><td>{pctOrDash(sm.zoneSwing)}</td></tr>
              <tr><td>投球の空振り率</td><td>{pctOrDash(sm.whiff)}</td><td>ゾーンのふちへの投球</td><td>{pctOrDash(sm.edge)}</td></tr>
            </tbody></table>
            <ul className="small-t" data-testid="advice">{advice(an).map((t, i) => <li key={i}>{t}</li>)}</ul>
          </div>
        </div>
        <div className="panel tablewrap">
          <h2>試合履歴（最新50件）</h2>
          {r.gameHistory.length === 0 && <p className="muted small-t">まだ試合をしていません</p>}
          <table className="t"><tbody>{r.gameHistory.slice(0, 50).map((g, i) => <tr key={i}><td className="small-t">{g.date}</td><td>{g.mode}</td><td>{g.away} {g.score} {g.home}</td><td>{g.result}</td></tr>)}</tbody></table>
        </div>
      </div>
    </div>
  );
}
