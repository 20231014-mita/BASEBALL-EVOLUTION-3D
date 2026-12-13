// Shared pointer handling for the 3D play area (match screen and drills).
// - one finger (pointerId) owns the bat/target cursor; other fingers are ignored
// - pointer capture keeps the drag alive when the finger leaves the element
// - cancel / lost capture / rotation / leaving the window never trigger a swing
// - "release" mode swings when the owning finger lifts; "button" mode only moves the cursor
import { useEffect, useRef } from 'react';
import type React from 'react';
import type { KeyBindings } from '../save/db';

export interface PlateView {
  screenToPlate(x: number, y: number): { x: number; y: number } | null;
  cursorPos: { x: number; y: number };
  targetPos: { x: number; y: number };
}

export interface PlayPointerOpts {
  view: () => PlateView | null;
  /** batting cursor active */
  batting: () => boolean;
  /** pitch target active */
  aiming: () => boolean;
  /** a swing may be started right now */
  canSwing: () => boolean;
  swing: () => void;
  /** 'release': lift finger to swing, 'button': swing only with the button */
  touchSwing: () => 'release' | 'button';
  /** drag sensitivity multiplier (0.5 - 2) */
  sensitivity: () => number;
  onFirstInput?: () => void;
}

interface Drag { id: number; x: number; y: number; cx: number; cy: number; k: number; moved: number; aiming: boolean }

const clampPlate = (x: number, y: number) => ({ x: Math.max(-0.6, Math.min(0.6, x)), y: Math.max(0.15, Math.min(1.5, y)) });

export function usePlayPointer(o: PlayPointerOpts) {
  const drag = useRef<Drag | null>(null);
  const opts = useRef(o);
  opts.current = o;

  // rotation / resize while dragging: the screen mapping changed, drop the drag without swinging
  useEffect(() => {
    const cancel = () => { drag.current = null; };
    window.addEventListener('orientationchange', cancel);
    window.addEventListener('resize', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('orientationchange', cancel);
      window.removeEventListener('resize', cancel);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    const c = opts.current;
    c.onFirstInput?.();
    const v = c.view();
    if (!v) return;
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      if (c.aiming()) { const p = v.screenToPlate(e.clientX, e.clientY); if (p) v.targetPos = p; return; }
      if (c.canSwing()) c.swing();
      return;
    }
    if (drag.current) return; // a second finger: ignore (prevents accidental swings / jumps)
    const a = v.screenToPlate(e.clientX, e.clientY);
    const b = v.screenToPlate(e.clientX + 100, e.clientY);
    const k = (a && b ? Math.abs(b.x - a.x) / 100 * 1.4 : 0.004) * Math.max(0.3, Math.min(3, c.sensitivity()));
    const aiming = c.aiming();
    const cur = aiming ? v.targetPos : v.cursorPos;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: cur.x, cy: cur.y, k, moved: 0, aiming };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const c = opts.current;
    const v = c.view();
    if (!v) return;
    if (e.pointerType === 'mouse') {
      const batting = c.batting(), aiming = c.aiming();
      if (!batting && !aiming) return;
      const p = v.screenToPlate(e.clientX, e.clientY);
      if (!p) return;
      if (aiming) v.targetPos = p; else v.cursorPos = p;
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    d.moved = Math.max(d.moved, Math.hypot(dx, dy));
    const p = clampPlate(d.cx + dx * d.k, d.cy - dy * d.k);
    if (d.aiming) { if (c.aiming()) v.targetPos = p; }
    else if (c.batting()) v.cursorPos = p;
  };

  const end = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (cancelled || d.aiming) return;
    const c = opts.current;
    // lifted outside the window (slid off the screen edge): treat as cancel
    const out = e.clientX < 0 || e.clientY < 0 || e.clientX > window.innerWidth || e.clientY > window.innerHeight;
    if (!out && c.touchSwing() === 'release' && c.canSwing()) c.swing();
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => end(e, false),
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => end(e, true),
    onLostPointerCapture: (e: React.PointerEvent<HTMLElement>) => { const d = drag.current; if (d && d.id === e.pointerId) drag.current = null; },
    /** for tests / state checks */
    isDragging: () => !!drag.current,
  };
}

// ---------------- keyboard / gamepad ----------------

export type KeyAction = 'pause' | 'left' | 'right' | 'up' | 'down' | 'swing' | 'meet' | 'power' | 'bunt';

/** Map a key event to a game action using the user's bindings (arrow keys / Enter always work too). */
export function keyAction(e: KeyboardEvent, keys: KeyBindings): KeyAction | null {
  const k = e.key.toLowerCase();
  if (k === keys.pause || k === 'escape') return 'pause';
  if (k === 'arrowleft' || k === keys.left) return 'left';
  if (k === 'arrowright' || k === keys.right) return 'right';
  if (k === 'arrowup' || k === keys.up) return 'up';
  if (k === 'arrowdown' || k === keys.down) return 'down';
  if (k === 'enter' || k === keys.swing) return 'swing';
  if (k === keys.meet) return 'meet';
  if (k === keys.power) return 'power';
  if (k === keys.bunt) return 'bunt';
  return null;
}

/** human-readable key name for the settings screen */
export function keyLabel(k: string): string {
  if (k === ' ') return 'スペース';
  if (k === 'escape') return 'Esc';
  if (k.startsWith('arrow')) return { arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓' }[k] ?? k;
  return k.length === 1 ? k.toUpperCase() : k;
}

export interface GamepadHandlers {
  /** stick / d-pad motion in plate metres per frame */
  move: (dx: number, dy: number) => void;
  swing: () => void;
  pause: () => void;
  mode: (m: 'meet' | 'power' | 'bunt') => void;
}

/** Standard-mapping gamepad: left stick / d-pad moves, A(0) swings/throws, X(2)/Y(3)/B(1) swing modes, Start(9) pauses. */
export function useGamepad(h: GamepadHandlers, enabled = true): void {
  const ref = useRef(h);
  ref.current = h;
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined' || !navigator.getGamepads) return;
    let raf = 0;
    const prev: boolean[] = [];
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const pads = navigator.getGamepads?.() ?? [];
      const gp = Array.from(pads).find((p) => p && p.connected);
      if (!gp) return;
      const ax = gp.axes[0] ?? 0, ay = gp.axes[1] ?? 0;
      const dead = (v: number) => (Math.abs(v) < 0.18 ? 0 : v);
      let dx = dead(ax), dy = -dead(ay);
      const b = (i: number) => !!gp.buttons[i]?.pressed;
      if (b(14)) dx = -1; if (b(15)) dx = 1; if (b(12)) dy = 1; if (b(13)) dy = -1;
      if (dx || dy) ref.current.move(dx * 0.012, dy * 0.012);
      const edge = (i: number) => { const now = b(i); const was = prev[i]; prev[i] = now; return now && !was; };
      if (edge(0)) ref.current.swing();
      if (edge(9)) ref.current.pause();
      if (edge(2)) ref.current.mode('meet');
      if (edge(3)) ref.current.mode('power');
      if (edge(1)) ref.current.mode('bunt');
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [enabled]);
}
