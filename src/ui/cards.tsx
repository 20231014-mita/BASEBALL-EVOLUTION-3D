// Card-style player displays: grade badges, original SVG portrait, pitcher aptitude,
// pitch-movement diagram (also used as the in-game pitch selector) and lineup diamond.
import type { ReactNode } from 'react';
import type { PitchType, Player, TeamColors } from '../core/types';
import { PITCH_NAMES, POS_LABEL, trajOf } from '../core/types';
import { PITCH_SPECS } from '../core/physics';
import { overall, rankLetter } from '../core/development';
import { clamp } from '../core/rng';

const DEFAULT_COLORS: TeamColors = { primary: '#1d3d7a', secondary: '#0d1f44', accent: '#f5c542' };
const SKIN = ['#f1c7a1', '#dca97f', '#b97f55', '#7a4f33'];
const HAIR = ['#1b1b1b', '#3b2618', '#6b4423', '#a07040', '#c9c9c9'];

/** Big italic grade letter (S..G) with a coloured plate. */
export function Grade({ v, size = 26 }: { v: number; size?: number }) {
  const r = rankLetter(v);
  return <span className={`grade g-${r}`} style={{ fontSize: size }} aria-label={`ランク${r}`}>{r}</span>;
}

/** Grade tile: label, big grade, numeric value. */
export function GradeTile({ label, v, value, sub, children }: { label: string; v: number; value?: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="gtile">
      <div className="gtile-l">{label}</div>
      <div className="gtile-b"><Grade v={v} /><span className="gtile-v">{value ?? Math.floor(v)}</span></div>
      {sub && <div className="gtile-s">{sub}</div>}
      {children}
    </div>
  );
}

/** Original, simple SVG bust of the player in team colours. */
export function Portrait({ p, colors = DEFAULT_COLORS, size = 72 }: { p: Player; colors?: TeamColors; size?: number }) {
  const ap = p.appearance;
  const skin = SKIN[ap.skin % 4];
  const hair = HAIR[ap.hair % 5];
  const w = 30 * ap.build;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className="portrait" aria-hidden>
      <defs>
        <linearGradient id={`pg-${p.id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#2b3f6b" /><stop offset="1" stopColor="#0b1326" /></linearGradient>
      </defs>
      <rect width="100" height="100" rx="12" fill={`url(#pg-${p.id})`} />
      {/* body */}
      <path d={`M${50 - w - 8} 100 Q${50 - w} 70 50 68 Q${50 + w} 70 ${50 + w + 8} 100 Z`} fill={colors.primary} stroke={colors.accent} strokeWidth="1.5" />
      <path d="M44 69 L50 78 L56 69" fill="none" stroke={colors.accent} strokeWidth="2" />
      <text x="50" y="94" textAnchor="middle" fontSize="13" fontWeight="900" fill={colors.accent}>{p.number}</text>
      {/* neck + head */}
      <rect x="44" y="56" width="12" height="13" fill={skin} />
      <ellipse cx="50" cy="45" rx="15" ry="17" fill={skin} />
      <rect x="36" y="38" width="3" height="10" fill={hair} />
      <rect x="61" y="38" width="3" height="10" fill={hair} />
      {ap.beard && <path d="M37 50 Q50 68 63 50 Q58 60 50 61 Q42 60 37 50Z" fill={hair} opacity=".85" />}
      <circle cx="44" cy="46" r="1.8" fill="#1a1a1a" /><circle cx="56" cy="46" r="1.8" fill="#1a1a1a" />
      <path d="M45 54 Q50 57 55 54" stroke="#6b3a2a" strokeWidth="1.4" fill="none" />
      {/* cap */}
      <path d="M34 38 Q35 22 50 22 Q65 22 66 38 Z" fill={colors.secondary} />
      <path d="M30 38 L70 38 Q72 42 66 41 L34 41 Q28 42 30 38Z" fill={colors.secondary} stroke={colors.accent} strokeWidth=".8" />
      <circle cx="50" cy="30" r="4" fill={colors.accent} />
    </svg>
  );
}

// -------------------------------------------------------------- pitchers

export interface Aptitude { starter: number; relief: number; closer: number }
export function pitcherAptitude(p: Player): Aptitude {
  const pt = p.pit;
  if (!pt) return { starter: 0, relief: 0, closer: 0 };
  const vel = clamp((pt.velocity - 125) * 2.4, 0, 100);
  const starter = clamp(pt.stamina * 0.65 + pt.control * 0.2 + pt.breaking * 0.15 + (p.role === 'SP' ? 6 : 0), 1, 99);
  const relief = clamp(pt.kRate * 0.3 + pt.control * 0.25 + pt.mental * 0.2 + vel * 0.25 + 4 - Math.max(0, pt.stamina - 75) * 0.2 + (p.role === 'RP' ? 6 : 0), 1, 99);
  const closer = clamp(pt.kRate * 0.3 + pt.mental * 0.3 + vel * 0.3 + pt.control * 0.1 + (p.role === 'CL' ? 8 : 0), 1, 99);
  return { starter, relief, closer };
}

/** Grade of a single pitch for display. */
export function pitchGrade(p: Player, t: PitchType, level: number): number {
  if (t === 'FF') return p.pit ? clamp((p.pit.velocity - 120) * 2.1 + (p.pit.kRate - 50) * 0.2, 1, 99) : 40;
  return clamp(level * 12 + 10 + ((p.pit?.breaking ?? 50) - 50) * 0.2, 1, 99);
}

export function pitchSpeed(p: Player, t: PitchType): number {
  return Math.round((p.pit?.velocity ?? 130) * PITCH_SPECS[t].speedFactor);
}

/** Screen direction of a pitch's movement, seen from behind the catcher (y up). */
export function pitchDir(t: PitchType, throws: 'L' | 'R'): { x: number; y: number } {
  if (t === 'FF') return { x: 0, y: 1 };
  if (t === 'KN') return { x: 0, y: -1 };
  const s = PITCH_SPECS[t];
  const ff = PITCH_SPECS.FF;
  // arm side of a RHP is the catcher's left
  let x = -(s.armSide - ff.armSide) * (throws === 'R' ? 1 : -1);
  let y = s.rise - ff.rise;
  const n = Math.hypot(x, y) || 1;
  x /= n; y /= n;
  return { x, y };
}

/**
 * Pitch diagram: ball in the centre, one arrow per pitch in its break direction.
 * With onSelect it becomes the pitch selector (buttons around the ball).
 */
export function PitchDiagram({ p, selected, onSelect, size = 220, auto }: { p: Player; selected?: PitchType; onSelect?: (t: PitchType) => void; size?: number; auto?: { label: string; onClick: () => void } }) {
  const c = size / 2;
  const items = p.pitches.map((a) => {
    const d = pitchDir(a.type, p.throws);
    const len = a.type === 'FF' ? 0.48 : 0.26 + a.level * 0.05; // fraction of radius
    return { ...a, d, len };
  });
  // label angles: true break direction, relaxed so labels keep a minimum angular gap
  const ang = items.map((it) => Math.atan2(it.d.y, it.d.x));
  const compact = size < 175;
  const minGap = Math.min((Math.PI * 2) / Math.max(1, items.length) * 0.96, (compact ? 66 : 74) / ((c - 8) * 0.86));
  for (let iter = 0; iter < 60; iter++) {
    const order = ang.map((v, i) => i).sort((x, y) => ang[x] - ang[y]);
    let moved = false;
    for (let k = 0; k < order.length && order.length > 1; k++) {
      const i = order[k], j = order[(k + 1) % order.length];
      let gap = ang[j] - ang[i];
      if (k === order.length - 1) gap += Math.PI * 2;
      if (gap < minGap) {
        const push = (minGap - gap) / 2 + 0.001;
        ang[i] -= push; ang[j] += push; moved = true;
      }
    }
    for (let i = 0; i < ang.length; i++) { while (ang[i] > Math.PI) ang[i] -= Math.PI * 2; while (ang[i] < -Math.PI) ang[i] += Math.PI * 2; }
    if (!moved) break;
  }
  const pos = ang.map((a) => ({ x: Math.cos(a), y: Math.sin(a) }));
  const R = c - 8;
  return (
    <div className={`pdiag ${compact ? 'compact' : ''}`} style={{ width: size, height: size }} data-testid="pitch-diagram">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={c} cy={c} r={R * 0.55} fill="none" stroke="rgba(255,255,255,.12)" strokeDasharray="4 5" />
        {items.map((it) => {
          const x2 = c + it.d.x * R * it.len;
          const y2 = c - it.d.y * R * it.len;
          const col = it.type === selected ? '#ffdf7e' : it.type === 'FF' ? '#7fd0ff' : '#ff9a4a';
          const ax = -it.d.x, ay = it.d.y; // reverse vector in screen coords
          const nx = -ay, ny = ax;
          const hx = x2 + ax * 9, hy = y2 + ay * 9;
          return (
            <g key={it.type}>
              <line x1={c} y1={c} x2={x2} y2={y2} stroke={col} strokeWidth={it.type === selected ? 7 : 5} strokeLinecap="round" opacity=".9" />
              <polygon points={`${x2 - ax * 4},${y2 - ay * 4} ${hx + nx * 7},${hy + ny * 7} ${hx - nx * 7},${hy - ny * 7}`} fill={col} />
            </g>
          );
        })}
        <circle cx={c} cy={c} r={size * 0.085} fill="#fafafa" stroke="#c33" strokeWidth="1.5" />
        <path d={`M${c - size * 0.05} ${c - size * 0.06} Q${c - size * 0.02} ${c} ${c - size * 0.05} ${c + size * 0.06}`} stroke="#d33" fill="none" strokeWidth="1.3" />
        <path d={`M${c + size * 0.05} ${c - size * 0.06} Q${c + size * 0.02} ${c} ${c + size * 0.05} ${c + size * 0.06}`} stroke="#d33" fill="none" strokeWidth="1.3" />
      </svg>
      {items.map((it, i) => {
        const L = pos[i];
        const left = c + L.x * R * 0.86;
        const top = c - L.y * R * 0.8;
        const g = pitchGrade(p, it.type, it.level);
        const body = (
          <>
            <span className="pd-name">{PITCH_NAMES[it.type]}</span>
            <span className="pd-sub"><Grade v={g} size={compact ? 12 : 14} />{it.type === 'FF' ? `${pitchSpeed(p, 'FF')}` : `Lv${it.level}`}</span>
          </>
        );
        const style = { left, top };
        return onSelect
          ? <button key={it.type} className={`pd-item btn ${it.type === selected ? 'gold' : ''}`} style={style} onClick={() => onSelect(it.type)} data-testid={`pitch-${it.type}`}>{body}</button>
          : <div key={it.type} className="pd-item" style={style}>{body}</div>;
      })}
      {auto && <button className="btn small ghost pd-auto" onClick={auto.onClick} data-testid="pitch-auto">{auto.label}</button>}
    </div>
  );
}

// -------------------------------------------------------------- full card

function Header({ p, colors }: { p: Player; colors: TeamColors }) {
  const ovr = overall(p);
  return (
    <div className="pcard-h" style={{ background: `linear-gradient(100deg, rgba(6,12,28,.35), rgba(6,12,28,.82) 60%), linear-gradient(100deg, ${colors.primary} 0%, ${colors.secondary} 70%)`, borderColor: colors.accent }}>
      <Portrait p={p} colors={colors} size={76} />
      <div className="grow">
        <div className="pcard-pos">{p.isPitcher ? (p.role === 'SP' ? '先発' : p.role === 'CL' ? '抑え' : '中継ぎ') : POS_LABEL[p.pos]} ・ {p.throws}投{p.bats === 'S' ? '両' : p.bats}打</div>
        <div className="pcard-name"><span className="pcard-num">{p.number}</span>{p.name}</div>
        <div className="pcard-meta">Lv.{p.level} ・ {p.age}歳 ・ {p.appearance.height}cm</div>
      </div>
      <div className="pcard-ovr"><div className="muted small-t">総合</div><Grade v={ovr} size={34} /><div>{ovr}</div></div>
    </div>
  );
}

const TRAJ_LABEL = ['', '弾道1 ゴロ型', '弾道2 ライナー型', '弾道3 中弾道', '弾道4 アーチ型'];

export function TrajIcon({ t }: { t: number }) {
  return (
    <svg width="54" height="22" viewBox="0 0 54 22" aria-hidden>
      <path d={`M2 20 Q27 ${20 - t * 5.5} 52 ${t >= 3 ? 14 : 18}`} stroke="#ffdf7e" strokeWidth="2.2" fill="none" strokeDasharray={t === 1 ? '3 3' : undefined} />
      <circle cx="52" cy={t >= 3 ? 14 : 18} r="2.4" fill="#fff" />
    </svg>
  );
}

export function PlayerCard({ p, colors = DEFAULT_COLORS, extra }: { p: Player; colors?: TeamColors; extra?: ReactNode }) {
  const b = p.bat;
  if (p.isPitcher && p.pit) {
    const pt = p.pit;
    const apt = pitcherAptitude(p);
    return (
      <div className="pcard" data-testid="player-card">
        <Header p={p} colors={colors} />
        <div className="pcard-sec">
          <div className="pcard-label">投手適性</div>
          <div className="apt">
            <GradeTile label="先発" v={apt.starter} value="" />
            <GradeTile label="中継ぎ" v={apt.relief} value="" />
            <GradeTile label="抑え" v={apt.closer} value="" />
          </div>
        </div>
        <div className="pcard-pitch">
          <div className="pcard-speed"><div className="muted small-t">最高球速</div><div className="big-num">{pt.velocity}<small>km/h</small></div></div>
          <PitchDiagram p={p} size={200} />
        </div>
        <div className="gtiles">
          <GradeTile label="コントロール" v={pt.control} />
          <GradeTile label="スタミナ" v={pt.stamina} />
          <GradeTile label="変化球" v={pt.breaking} />
          <GradeTile label="奪三振" v={pt.kRate} />
          <GradeTile label="精神力" v={pt.mental} />
          <GradeTile label="守備" v={pt.fielding} />
        </div>
        {extra}
      </div>
    );
  }
  const t = trajOf(p);
  return (
    <div className="pcard" data-testid="player-card">
      <Header p={p} colors={colors} />
      <div className="gtiles bat">
        <div className="gtile traj"><div className="gtile-l">弾道</div><div className="gtile-b"><span className="traj-n">{t}</span><TrajIcon t={t} /></div><div className="gtile-s">{TRAJ_LABEL[t]}</div></div>
        <GradeTile label="ミート" v={b.contact} />
        <GradeTile label="パワー" v={b.power} />
        <GradeTile label="走力" v={b.speed} />
        <GradeTile label="肩力" v={b.arm} />
        <GradeTile label="守備力" v={b.fielding} />
        <GradeTile label="捕球" v={b.catching} />
        <GradeTile label="選球眼" v={b.eye} />
      </div>
      {extra}
    </div>
  );
}

// -------------------------------------------------------------- lineup diamond

/** Field coordinates (% of box) for each defensive position, seen from behind home. */
export const DIAMOND_POS: Record<string, { x: number; y: number }> = {
  P: { x: 50, y: 58 }, C: { x: 50, y: 90 }, '1B': { x: 75, y: 58 }, '2B': { x: 63, y: 40 }, '3B': { x: 25, y: 58 },
  SS: { x: 37, y: 40 }, LF: { x: 16, y: 20 }, CF: { x: 50, y: 9 }, RF: { x: 84, y: 20 }, DH: { x: 88, y: 88 },
};

export function teamRank(ovrs: number[]): string {
  if (!ovrs.length) return 'G';
  const a = ovrs.reduce((x, y) => x + y, 0) / ovrs.length;
  if (a >= 75) return 'SS';
  if (a >= 68) return 'S';
  return rankLetter(a + 18);
}

export function MiniCard({ p, order, pos, colors = DEFAULT_COLORS, onClick, sel }: { p: Player; order?: number; pos: string; colors?: TeamColors; onClick?: () => void; sel?: boolean }) {
  const ovr = overall(p);
  return (
    <button className={`mcard ${sel ? 'sel' : ''}`} onClick={onClick} style={{ borderColor: sel ? '#ffdf7e' : colors.accent }} data-testid={`mcard-${pos}`}>
      <Portrait p={p} colors={colors} size={34} />
      <span className="mcard-t">
        <span className="mcard-pos" style={{ background: colors.primary }}>{order ? `${order}番 ` : ''}{pos === 'DH' ? 'DH' : POS_LABEL[pos as keyof typeof POS_LABEL] ?? pos}</span>
        <span className="mcard-n">{p.name.split(' ')[0]}</span>
      </span>
      <Grade v={ovr} size={16} />
    </button>
  );
}
