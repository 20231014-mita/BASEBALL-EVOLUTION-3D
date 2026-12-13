import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useGame } from './store';
import { drawLogo } from '../game/textures';
import type { Player, TeamLogo } from '../core/types';
import { POS_LABEL, avg, era, fmt3 } from '../core/types';
import { overall, rankLetter } from '../core/development';

export function TopBar({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <div className="topbar">
      {onBack && <button className="back" onClick={onBack} aria-label="戻る" data-testid="back">◀ 戻る</button>}
      <h1>{title}</h1>
      {right}
      <SaveIndicator />
    </div>
  );
}

export function SaveIndicator() {
  const { status, data, lastSavedAt } = useGame();
  if (!data) return null;
  const label = status.state === 'pending' || status.state === 'saving' ? '保存中…' : status.state === 'saved' ? '✓ 保存済み' : status.state === 'error' ? '⚠ 保存失敗' : status.state === 'readonly' ? '⚠ 保存停止中' : '自動保存';
  const title = [status.message, lastSavedAt ? `最終保存 ${new Date(lastSavedAt).toLocaleString('ja-JP')}` : '未保存'].filter(Boolean).join(' / ');
  return <span className={`save-ind ${status.state}`} title={title} data-testid="save-indicator">{label}{lastSavedAt && status.state === 'saved' ? <small className="save-time"> {new Date(lastSavedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}</small> : null}</span>;
}

export function Toasts() {
  const { toasts } = useGame();
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
    </div>
  );
}

export function Modal({ title, children, onClose, actions }: { title: string; children: ReactNode; onClose?: () => void; actions?: ReactNode }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <h3>{title}</h3>
        {children}
        {actions && <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>{actions}</div>}
      </div>
    </div>
  );
}

export function Confirm({ title, message, onYes, onNo, yesLabel = 'はい', danger }: { title: string; message: ReactNode; onYes: () => void; onNo: () => void; yesLabel?: string; danger?: boolean }) {
  return (
    <Modal title={title} onClose={onNo} actions={<>
      <button className="btn ghost" onClick={onNo}>キャンセル</button>
      <button className={`btn ${danger ? 'red' : 'gold'}`} onClick={onYes} data-testid="confirm-yes">{yesLabel}</button>
    </>}>
      <div>{message}</div>
    </Modal>
  );
}

export function Logo({ logo, size = 36 }: { logo: TeamLogo; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = size * dpr;
    c.height = size * dpr;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    drawLogo(ctx, logo, c.width / 2, c.height / 2, c.width * 0.96);
  }, [logo, logo.bg, logo.fg, logo.shape, logo.text, size]);
  return <canvas ref={ref} style={{ width: size, height: size, flex: 'none' }} />;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, l]) => <button key={k} role="tab" className={`tab ${value === k ? 'on' : ''}`} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

export function RatingBar({ label, value, max = 100, suffix }: { label: string; value: number; max?: number; suffix?: string }) {
  const v = Math.floor(value);
  const pct = Math.max(0, Math.min(100, (v / max) * 100));
  const r = rankLetter(max === 100 ? v : (v - 110) * 1.8);
  const color = pct > 80 ? '#ff5ad1' : pct > 65 ? '#ff8a4a' : pct > 50 ? '#f5e04a' : pct > 35 ? '#8fe05a' : '#4ac2ff';
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '84px 24px 1fr 46px', gap: 6, alignItems: 'center', fontSize: 13, margin: '3px 0' }}>
      <span className="muted">{label}</span>
      <span className={`rank ${r}`}>{r}</span>
      <div className="bar"><i style={{ width: `${pct}%`, background: color }} /></div>
      <span style={{ textAlign: 'right' }}>{v}{suffix ?? ''}</span>
    </div>
  );
}

export function playerLine(p: Player): string {
  if (p.isPitcher) {
    const s = p.season.pit;
    return `${s.W}勝${s.L}敗${s.SV ? `${s.SV}S` : ''} 防${era(s).toFixed(2)} ${s.SO}K`;
  }
  const s = p.season.bat;
  return `${fmt3(avg(s))} ${s.HR}本 ${s.RBI}点`;
}

export function PlayerRow({ p, onClick, extra }: { p: Player; onClick?: () => void; extra?: ReactNode }) {
  return (
    <tr className={onClick ? 'click' : ''} onClick={onClick}>
      <td>{p.number} {p.name}{p.injuryDays ? ' 🤕' : ''}</td>
      <td>{POS_LABEL[p.pos]}</td>
      <td>{p.age}</td>
      <td><span className={`rank ${rankLetter(overall(p))}`}>{rankLetter(overall(p))}</span>{overall(p)}</td>
      <td>{playerLine(p)}</td>
      {extra && <td>{extra}</td>}
    </tr>
  );
}

export function useInterval(fn: () => void, ms: number | null) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (ms === null) return;
    const id = setInterval(() => saved.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export function Countdown({ seconds, onDone }: { seconds: number; onDone: () => void }) {
  const [w, setW] = useState(100);
  useEffect(() => {
    const id = requestAnimationFrame(() => setW(0));
    const t = setTimeout(onDone, seconds * 1000);
    return () => { cancelAnimationFrame(id); clearTimeout(t); };
  }, []); // eslint-disable-line
  return <div className="timerbar" style={{ width: `${w}%`, transitionDuration: `${seconds}s` }} />;
}

export function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
