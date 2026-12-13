import { useGame } from '../store';
import { TopBar } from '../common';
import { userTeam } from '../../core/season';
import { avg, era, fmt3, ipStr } from '../../core/types';

export function RecordsScreen({ onBack }: { onBack: () => void }) {
  const { data } = useGame();
  const d = data!;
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
        <div className="panel tablewrap">
          <h2>試合履歴（最新50件）</h2>
          {r.gameHistory.length === 0 && <p className="muted small-t">まだ試合をしていません</p>}
          <table className="t"><tbody>{r.gameHistory.slice(0, 50).map((g, i) => <tr key={i}><td className="small-t">{g.date}</td><td>{g.mode}</td><td>{g.away} {g.score} {g.home}</td><td>{g.result}</td></tr>)}</tbody></table>
        </div>
      </div>
    </div>
  );
}
