import { useState } from 'react';
import type { BatRatings, PitchRatings, Player, PitchType } from '../core/types';
import { ALL_PITCHES, GROWTH_LABEL, PITCH_NAMES, POS_LABEL, avg, era, fmt3, ipStr } from '../core/types';
import { BAT_LABEL, PIT_LABEL, buyAbility, overall, pitchLevelCost, rankLetter, upgradeBat, upgradeCost, upgradePit, upgradePitchLevel, xpToNext } from '../core/development';
import { ABILITIES, ABILITY_MAP } from '../core/abilities';
import { RatingBar } from './common';

export function PlayerDetail({ p, editable, onChange }: { p: Player; editable?: boolean; onChange?: (fn: (p: Player) => void) => void }) {
  const [tab, setTab] = useState<'ratings' | 'abilities' | 'stats'>('ratings');
  const change = (fn: (p: Player) => void) => onChange?.(fn);
  const batKeys: (keyof BatRatings)[] = ['contact', 'power', 'speed', 'arm', 'fielding', 'catching', 'eye', 'mental', 'vsLeft', 'clutch'];
  const pitKeys: (keyof PitchRatings)[] = ['velocity', 'control', 'stamina', 'breaking', 'kRate', 'mental', 'fielding'];
  const ovr = overall(p);
  return (
    <div data-testid="player-detail">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <div style={{ fontSize: 22, fontWeight: 900 }}>{p.number} {p.name}</div>
        <span className={`rank ${rankLetter(ovr)}`} style={{ fontSize: 22 }}>{rankLetter(ovr)}</span><span>総合{ovr}</span>
      </div>
      <div className="muted small-t">{p.isPitcher ? `投手（${p.role === 'SP' ? '先発' : p.role === 'CL' ? '抑え' : '中継ぎ'}）` : POS_LABEL[p.pos]} ・ {p.age}歳 ・ {p.throws}投{p.bats === 'S' ? '両' : p.bats}打 ・ {p.appearance.height}cm ・ 成長:{GROWTH_LABEL[p.growth]} ・ 調子{'★'.repeat(p.condition)}{'☆'.repeat(5 - p.condition)} ・ 疲労{Math.round(p.fatigue)}{p.injuryDays ? ` ・ 故障中(${p.injuryDays}日)` : ''}</div>
      <div className="row small-t" style={{ margin: '6px 0' }}>
        <span>Lv.{p.level}</span>
        <div className="bar grow" style={{ maxWidth: 160 }}><i style={{ width: `${(p.xp / xpToNext(p.level)) * 100}%`, background: 'var(--accent)' }} /></div>
        <span className="gold-t">能力ポイント {p.points}</span>
      </div>
      <div className="row" style={{ marginBottom: 8 }}>
        {(['ratings', 'abilities', 'stats'] as const).map((t) => <button key={t} className={`btn small ${tab === t ? 'gold' : 'ghost'}`} onClick={() => setTab(t)}>{t === 'ratings' ? '能力' : t === 'abilities' ? '特殊能力' : '成績'}</button>)}
      </div>
      {tab === 'ratings' && (
        <div>
          {p.isPitcher && p.pit && pitKeys.map((k) => (
            <div key={k} className="row" style={{ flexWrap: 'nowrap' }}>
              <div className="grow"><RatingBar label={PIT_LABEL[k]} value={p.pit![k]} max={k === 'velocity' ? 165 : 100} suffix={k === 'velocity' ? 'km' : ''} /></div>
              {editable && <button className="btn small ghost" disabled={p.points < upgradeCost(p.pit![k], k === 'velocity')} onClick={() => change((q) => { upgradePit(q, k); })}>+1 ({upgradeCost(p.pit![k], k === 'velocity')})</button>}
            </div>
          ))}
          {p.isPitcher && (
            <div className="panel" style={{ marginTop: 8 }}>
              <h2>球種</h2>
              {p.pitches.map((a) => (
                <div key={a.type} className="row small-t" style={{ marginBottom: 4 }}>
                  <span className="grow">{PITCH_NAMES[a.type]} {a.type !== 'FF' ? '▮'.repeat(a.level) + '▯'.repeat(7 - a.level) : ''}</span>
                  {editable && a.type !== 'FF' && a.level < 7 && <button className="btn small ghost" disabled={p.points < pitchLevelCost(a.level)} onClick={() => change((q) => { upgradePitchLevel(q, a.type); })}>変化量+1 ({pitchLevelCost(a.level)})</button>}
                </div>
              ))}
              {editable && p.pitches.length < 6 && (
                <div className="row small-t">新球種習得(60)：{ALL_PITCHES.filter((t) => !p.pitches.some((a) => a.type === t)).map((t: PitchType) => <button key={t} className="btn small ghost" disabled={p.points < 60} onClick={() => change((q) => { upgradePitchLevel(q, t); })}>{PITCH_NAMES[t]}</button>)}</div>
              )}
            </div>
          )}
          {(!p.isPitcher || true) && <div style={{ marginTop: p.isPitcher ? 8 : 0 }}>{p.isPitcher && <div className="muted small-t">打撃・守備</div>}
            {batKeys.filter((k) => !p.isPitcher || ['contact', 'power', 'speed', 'fielding'].includes(k)).map((k) => (
              <div key={k} className="row" style={{ flexWrap: 'nowrap' }}>
                <div className="grow"><RatingBar label={BAT_LABEL[k]} value={p.bat[k]} /></div>
                {editable && !p.isPitcher && <button className="btn small ghost" disabled={p.points < upgradeCost(p.bat[k])} onClick={() => change((q) => { upgradeBat(q, k); })} data-testid={`up-${k}`}>+1 ({upgradeCost(p.bat[k])})</button>}
              </div>
            ))}
          </div>}
        </div>
      )}
      {tab === 'abilities' && (
        <div>
          <div style={{ marginBottom: 8 }}>{p.abilities.length ? p.abilities.map((a) => <span key={a} className="chip gold" title={ABILITY_MAP[a]?.desc}>{ABILITY_MAP[a]?.name}</span>) : <span className="muted small-t">特殊能力なし</span>}</div>
          {editable && (
            <table className="t"><tbody>
              {ABILITIES.filter((a) => !p.abilities.includes(a.id) && (a.kind === 'any' || (a.kind === 'pit') === p.isPitcher)).map((a) => (
                <tr key={a.id}><td>{a.name}<div className="muted small-t">{a.desc}（Lv{a.minLevel}〜）</div></td><td>
                  <button className="btn small ghost" disabled={p.points < a.cost || p.level < a.minLevel} onClick={() => change((q) => { buyAbility(q, a.id); })}>習得 {a.cost}pt</button></td></tr>
              ))}
            </tbody></table>
          )}
        </div>
      )}
      {tab === 'stats' && (
        <div className="tablewrap">
          <table className="t">
            <thead>{p.isPitcher ? <tr><th>年</th><th>試</th><th>勝</th><th>敗</th><th>S</th><th>回</th><th>K</th><th>防</th></tr> : <tr><th>年</th><th>試</th><th>打数</th><th>安</th><th>本</th><th>点</th><th>盗</th><th>率</th></tr>}</thead>
            <tbody>
              {[...p.history.map((h) => ({ label: String(h.year), bat: h.bat, pit: h.pit })), { label: '今季', bat: p.season.bat, pit: p.season.pit }, { label: '通算', bat: { ...p.career.bat }, pit: { ...p.career.pit } }].map((r) => p.isPitcher
                ? <tr key={r.label}><td>{r.label}</td><td>{r.pit.G}</td><td>{r.pit.W}</td><td>{r.pit.L}</td><td>{r.pit.SV}</td><td>{ipStr(r.pit.OUTS)}</td><td>{r.pit.SO}</td><td>{era(r.pit).toFixed(2)}</td></tr>
                : <tr key={r.label}><td>{r.label}</td><td>{r.bat.G}</td><td>{r.bat.AB}</td><td>{r.bat.H}</td><td>{r.bat.HR}</td><td>{r.bat.RBI}</td><td>{r.bat.SB}</td><td>{fmt3(avg(r.bat))}</td></tr>)}
            </tbody>
          </table>
          {p.titles.length > 0 && <div style={{ marginTop: 8 }}>{p.titles.map((t, i) => <span key={i} className="chip gold">{t}</span>)}</div>}
        </div>
      )}
    </div>
  );
}
