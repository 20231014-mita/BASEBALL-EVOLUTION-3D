// Practice drills & home-run derby on the real 3D view and the real batting / pitching / play engines.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Match, type MatchState } from '../core/match';
import { cpuPitchChoice, cpuSwing, executePitch, judgePitch, stealTimes, type PitchChoice } from '../core/ai';
import type { SwingMode } from '../core/batting';
import { resolvePlay, type PlayDeciders, type PlayOutcome } from '../core/play';
import { computePitch, simulateBattedBall, type FlightResult } from '../core/physics';
import { PITCH_NAMES, POS_LABEL, type Difficulty, type PitchType } from '../core/types';
import { MatchView, webglAvailable } from '../game/view';
import { audio } from '../game/audio';
import { useGame } from './store';
import { Countdown, Modal } from './common';
import { PitchDiagram } from './cards';

export type DrillKind = 'derby' | 'batting' | 'pitching' | 'fielding' | 'running' | 'tutorial';

export interface DrillSummary {
  kind: DrillKind;
  attempts: number;
  hits: number;
  hr: number;
  longest: number;
  outs: number;
  strikes: number;
  ks: number;
  walks: number;
  steals: number;
  caught: number;
  extra: number;
  lines: string[];
}

interface Props {
  kind: DrillKind;
  state: MatchState; // user team is `away` when batting drills, `home` when defending
  difficulty: Difficulty;
  pitchMix?: 'straight' | 'mixed';
  maxOuts?: number; // derby
  onExit: (s: DrillSummary) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BASE_NAME = ['', '一塁', '二塁', '三塁', '本塁'];

const TUTORIAL_STEPS = [
  'ようこそ！ まずはバッティングです。画面を指でなぞると、バット型のミートカーソルが動きます。白い輪がバットの芯です。白い枠がストライクゾーン。',
  '指を画面に置いたままバットを球の通り道に合わせ、球が芯に来た瞬間に指を離すとスイングします（PCはマウスで動かしてクリックかスペースキー）。',
  '芯で捉えると強い打球に。バットの根元（手元側）に当たると詰まった弱い打球になります。「強振」はバットが細く短くなる代わりに打球が強くなり、「バント」はバットが水平になります。',
  'ボール球は見逃してもOK。ストライクゾーン（白い枠）に来た球を狙いましょう。',
  'いいですね！ 守備は「自動」でも遊べます。設定で手動守備・手動走塁に切り替えると、送球先や進塁を自分で判断できます。',
  'これでチュートリアルは完了です。「戻る」から試合モードに挑戦してみましょう！',
];

function emptySummary(kind: DrillKind): DrillSummary {
  return { kind, attempts: 0, hits: 0, hr: 0, longest: 0, outs: 0, strikes: 0, ks: 0, walks: 0, steals: 0, caught: 0, extra: 0, lines: [] };
}

function flightDistance(f: FlightResult): number {
  if (f.landing) return Math.hypot(f.landing.x, f.landing.z);
  let d = 0;
  for (const s of f.samples) d = Math.max(d, Math.hypot(s.x, s.z));
  return d;
}

export function Drill({ kind, state, difficulty, pitchMix = 'mixed', maxOuts = 10, onExit }: Props) {
  const { settings, setSettings } = useGame();
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<MatchView | null>(null);
  const mRef = useRef(new Match(state));
  const m = mRef.current;
  const alive = useRef(true);
  const sumRef = useRef<DrillSummary>(emptySummary(kind));
  const [, setTick] = useState(0);
  const rerender = useCallback(() => setTick((t) => t + 1), []);
  const [banner, setBanner] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState('');
  const [phase, setPhase] = useState<'idle' | 'bat' | 'aim' | 'watch' | 'done'>('idle');
  const [swingMode, setSwingModeState] = useState<SwingMode>('meet');
  const swingModeRef = useRef<SwingMode>('meet');
  const [pitchType, setPitchType] = useState<PitchType>('FF');
  const [prompt, setPrompt] = useState<{ kind: 'throw'; options: number[]; suggested: number; fielder: string } | { kind: 'advance'; text: string; suggested: boolean } | null>(null);
  const promptResolve = useRef<((v: number | boolean) => void) | null>(null);
  const aimResolve = useRef<((c: PitchChoice) => void) | null>(null);
  const stealReq = useRef(false);
  const [menu, setMenu] = useState(false);
  const pausedRef = useRef(false);
  const [tutStep, setTutStep] = useState(0);
  const [count, setCount] = useState({ b: 0, s: 0 });
  const [noGL] = useState(() => !webglAvailable());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const show = async (t: string, ms = 900) => { setBanner(t); await sleep(ms); setBanner(null); };

  const deciders = (): PlayDeciders | undefined => {
    if (kind === 'fielding') {
      return {
        throwTarget: async (info) => {
          setPrompt({ kind: 'throw', options: info.options, suggested: info.suggested, fielder: POS_LABEL[info.fielder] });
          const r = await new Promise<number | boolean>((res) => { promptResolve.current = res; });
          setPrompt(null);
          return typeof r === 'number' ? r : info.suggested;
        },
      };
    }
    if (kind === 'running') {
      return {
        advance: async (info) => {
          setPrompt({ kind: 'advance', text: info.kind === 'tagup' ? 'タッチアップする？' : '次の塁を狙う？', suggested: info.suggested });
          const r = await new Promise<number | boolean>((res) => { promptResolve.current = res; });
          setPrompt(null);
          return typeof r === 'boolean' ? r : info.suggested;
        },
      };
    }
    return undefined;
  };

  /** batter for drills that rotate through the lineup */
  const nextBatter = () => { m.off.idx = (m.off.idx + 1) % 9; m.s.balls = 0; m.s.strikes = 0; setCount({ b: 0, s: 0 }); };

  const placeRunners = () => {
    // fielding / running drills: random runners from the offense (never the batter)
    const pool = m.off.order.filter((id) => id !== m.batterId);
    const rng = m.rng;
    if (kind === 'running') {
      m.s.bases = [pool[0], rng.chance(0.3) ? pool[1] : null, null];
    } else {
      m.s.bases = [rng.chance(0.55) ? pool[0] : null, rng.chance(0.35) ? pool[1] : null, rng.chance(0.25) ? pool[2] : null];
    }
    m.s.outs = m.rng.int(0, 1);
  };

  const oneRep = async (v: MatchView): Promise<void> => {
    const sum = sumRef.current;
    const rng = m.rng;
    if (kind === 'fielding' || kind === 'running') { if (m.s.balls === 0 && m.s.strikes === 0) placeRunners(); }
    else { m.s.bases = [null, null, null]; m.s.outs = 0; }
    v.setupAtBat(m);
    rerender();
    const humanBats = kind === 'batting' || kind === 'derby' || kind === 'tutorial';
    const humanPitches = kind === 'pitching';
    // --- choose the pitch ---
    let choice: PitchChoice;
    if (humanPitches) {
      setPhase('aim');
      v.showTarget = true;
      v.showCursor = false;
      choice = await new Promise<PitchChoice>((res) => { aimResolve.current = res; });
      v.showTarget = false;
      if (!alive.current) return;
    } else if (kind === 'derby') {
      choice = { type: 'FF', target: { x: rng.normal(0, 0.1), y: 0.78 + rng.normal(0, 0.1) } };
    } else if (pitchMix === 'straight' || kind === 'tutorial') {
      choice = { type: 'FF', target: { x: rng.normal(0, 0.14), y: 0.78 + rng.normal(0, 0.12) } };
    } else {
      choice = cpuPitchChoice(m, rng, difficulty);
    }
    let traj;
    if (kind === 'derby' || kind === 'tutorial') {
      traj = computePitch({ type: 'FF', level: 0, velocityKmh: kind === 'tutorial' ? 115 : 128 + rng.normal(0, 2), throws: m.pitcher.throws, target: choice.target, breakMul: 1, nobi: false, seed: rng.int(0, 1e6) });
    } else {
      traj = executePitch(m, choice, rng).traj;
    }
    // --- swing ---
    const steal = kind === 'running' && stealReq.current && m.s.bases[0] && !m.s.bases[1] ? 1 : null;
    stealReq.current = false;
    const cpuIn = humanBats ? null : cpuSwing(m, traj, rng, kind === 'pitching' ? difficulty : 3, steal ? { kind: 'normal' } : { kind: 'normal' });
    if (humanBats) { setPhase('bat'); v.showCursor = true; v.setSwingMode(swingModeRef.current, m.batter.bat.contact, m.batter.abilities.includes('avgHitter')); }
    else setPhase('watch');
    const swing = await v.playPitch(traj, cpuIn, humanBats, steal);
    if (!alive.current) return;
    const res = judgePitch(m, traj, swing, rng);
    v.pitchCall(res.call, traj);
    v.showCursor = false;
    setSubtitle(`${traj.speedKmh}km/h ${PITCH_NAMES[traj.type]}`);
    sum.attempts++;

    // steal resolution (running drill)
    if (steal && res.call !== 'inplay' && res.call !== 'foul' && res.call !== 'buntfoul') {
      const t = stealTimes(m, 1, traj.crossT, rng);
      const safe = t.runner < t.defense;
      await v.animateThrowTo(2, safe);
      if (safe) { sum.steals++; m.s.bases = [null, m.s.bases[0], m.s.bases[2]]; } else { sum.caught++; m.s.bases = [null, m.s.bases[1], m.s.bases[2]]; }
      sum.lines.unshift(safe ? '盗塁成功！' : '盗塁失敗…');
      await show(safe ? '盗塁成功！' : '盗塁失敗', 900);
    }

    if (res.call !== 'inplay') {
      if (res.contact && (res.call === 'foul' || res.call === 'buntfoul')) { audio.bat(0.4); await v.playFoul(res.contact); }
      const isStrike = res.call === 'called' || res.call === 'swinging' || res.call === 'foul' || res.call === 'buntfoul';
      if (kind === 'derby') {
        if (swing || res.call === 'called') { sum.outs++; await show(res.call === 'foul' ? 'ファウル（アウト）' : res.call === 'called' ? '見逃し（アウト）' : '空振り（アウト）', 700); }
        else await show('ボール', 450);
        return;
      }
      // count-based drills
      let b = m.s.balls, s2 = m.s.strikes;
      if (res.call === 'ball') b++;
      else if (res.call === 'hbp') b = 4;
      else if (isStrike && !(res.call === 'foul' && s2 === 2)) s2++;
      if (isStrike) sum.strikes++;
      if (s2 >= 3) { await show('三振！', 800); sum.ks++; sum.lines.unshift(`${m.batter.name}：三振`); nextBatter(); }
      else if (b >= 4) { await show(res.call === 'hbp' ? 'デッドボール' : 'フォアボール', 800); sum.walks++; sum.lines.unshift(`${m.batter.name}：四死球`); nextBatter(); }
      else { m.s.balls = b; m.s.strikes = s2; setCount({ b, s: s2 }); await show(res.call === 'ball' ? 'ボール' : res.call === 'foul' ? 'ファウル' : 'ストライク', 500); }
      return;
    }

    // --- ball in play ---
    audio.bat(Math.min(1, (res.contact?.ev ?? 120) / 170));
    const flight = simulateBattedBall(res.contact!.start, res.contact!.velocity, res.contact!.spin, m.stadium);
    const dist = flightDistance(flight);
    const outcome: PlayOutcome = await resolvePlay({
      contact: res.contact!, flight, defense: m.defense(), batter: m.batter, runners: m.s.bases.map((id) => (id ? m.p(id) : null)),
      outs: m.s.outs, stadium: m.stadium, rng, bunt: swing?.mode === 'bunt', deciders: deciders(), aggression: 0.5,
    });
    setPhase('watch');
    await v.playTimeline(outcome.timeline, { speed: settingsRef.current.skipCutscenes ? 2 : 1, mt: m });
    if (!alive.current) return;
    setSubtitle(`${outcome.description}（打球速度${Math.round(res.contact!.ev)}km/h・角度${Math.round(res.contact!.la)}°・飛距離${Math.round(dist)}m）`);
    const hit = ['single', 'double', 'triple', 'hr'].includes(outcome.result);
    if (outcome.result === 'hr') { sum.hr++; sum.longest = Math.max(sum.longest, Math.round(dist)); }
    if (hit) sum.hits++;
    if (kind === 'derby') {
      if (outcome.result === 'hr') { audio.roar(0.9, 2.5); await show(`HOME RUN! ${Math.round(dist)}m`, 1300); }
      else { sum.outs++; await show('アウト', 700); }
      return;
    }
    if (kind === 'fielding') {
      sum.outs += outcome.outs;
      sum.lines.unshift(`${outcome.description}（アウト${outcome.outs}）`);
      await show(outcome.outs >= 2 ? 'ダブルプレー！' : outcome.outs === 1 ? 'アウト！' : hit ? 'ヒット' : 'セーフ', 900);
      nextBatter();
      return;
    }
    if (kind === 'running') {
      const before = m.s.bases.filter(Boolean).length;
      const gained = outcome.runs.length * 2 + outcome.bases.filter(Boolean).length - before;
      sum.extra += Math.max(0, gained);
      sum.outs += outcome.outs;
      sum.lines.unshift(`${outcome.description}`);
      await show(outcome.runs.length ? `${outcome.runs.length}点！` : outcome.outs ? 'アウト' : '進塁', 900);
      m.s.bases = outcome.bases;
      if (m.s.bases.every((x) => !x) || outcome.outs) m.s.bases = [null, null, null];
      nextBatter();
      return;
    }
    sum.lines.unshift(`${m.batter.name}：${outcome.description}`);
    await show(outcome.result === 'hr' ? 'HOME RUN!' : hit ? 'HIT!' : 'アウト', outcome.result === 'hr' ? 1300 : 800);
    if (kind === 'pitching') nextBatter();
    else { m.s.balls = 0; m.s.strikes = 0; setCount({ b: 0, s: 0 }); }
  };

  useEffect(() => {
    if (noGL || !host.current) return;
    alive.current = true;
    audio.unlock();
    audio.startCrowd();
    const v = new MatchView(host.current, {
      quality: settings.quality, time: m.s.settings.time, stadium: m.s.settings.stadium,
      crowdColors: [m.s.home.colors.secondary, m.s.home.colors.primary, m.s.away.colors.secondary],
    });
    v.pitchSpeed = kind === 'tutorial' ? Math.min(settings.pitchSpeed, 0.6) : settings.pitchSpeed;
    v.battingAssist = kind === 'tutorial' ? true : settings.battingAssist;
    v.showLanding = settings.showLanding;
    v.baseCam = settings.camera;
    viewRef.current = v;
    (window as unknown as { __be3d?: unknown }).__be3d = { match: m, view: v };
    v.events.onPlayEvent = (type, text) => { if (text && type !== 'out' && type !== 'safe') setSubtitle(text); };
    const run = async () => {
      v.setupAtBat(m);
      v.setCamera(settings.camera === 'tv' ? 'tv' : 'catcher', true);
      await show(kind === 'derby' ? 'HOME RUN DERBY' : 'PRACTICE', 1100);
      while (alive.current) {
        while (pausedRef.current && alive.current) await sleep(100);
        if (!alive.current) break;
        if (kind === 'derby' && sumRef.current.outs >= maxOuts) break;
        try {
          await oneRep(v);
        } catch (e) {
          console.error(e);
          setSubtitle('エラーが発生したためやり直します');
        }
        m.sync();
        rerender();
        if (kind === 'tutorial') setTutStep((x) => Math.min(TUTORIAL_STEPS.length - 1, x + (sumRef.current.attempts % 2 === 0 ? 1 : 0)));
        await sleep(250);
        v.setCamera(settingsRef.current.camera === 'tv' ? 'tv' : 'catcher');
      }
      if (alive.current) {
        setPhase('done');
        v.setCamera('field');
        audio.fanfare();
      }
    };
    void run();
    return () => {
      alive.current = false;
      promptResolve.current?.(false);
      aimResolve.current?.({ type: 'FF', target: { x: 0, y: 0.78 } });
      audio.stopCrowd();
      v.dispose();
      viewRef.current = null;
    };
  }, []); // eslint-disable-line

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.pitchSpeed = kind === 'tutorial' ? Math.min(settings.pitchSpeed, 0.6) : settings.pitchSpeed;
    v.battingAssist = kind === 'tutorial' ? true : settings.battingAssist;
    v.baseCam = settings.camera;
    v.setQuality(settings.quality);
  }, [settings, kind]);

  // ---------- input ----------
  const touchStart = useRef<{ x: number; y: number; cx: number; cy: number; k: number } | null>(null);
  const onPointerMove = (e: React.PointerEvent) => {
    const v = viewRef.current;
    if (!v || (phase !== 'bat' && phase !== 'aim' && phase !== 'idle')) return;
    const batting = phase !== 'aim';
    if (e.pointerType === 'mouse') {
      const p = v.screenToPlate(e.clientX, e.clientY);
      if (!p) return;
      if (batting) v.cursorPos = p; else v.targetPos = p;
    } else if (touchStart.current) {
      const t = touchStart.current;
      const p = { x: Math.max(-0.6, Math.min(0.6, t.cx + (e.clientX - t.x) * t.k)), y: Math.max(0.15, Math.min(1.5, t.cy - (e.clientY - t.y) * t.k)) };
      if (batting) v.cursorPos = p; else v.targetPos = p;
    }
  };
  const onPointerDown = (e: React.PointerEvent) => {
    audio.unlock();
    const v = viewRef.current;
    if (!v) return;
    if (e.pointerType !== 'mouse') {
      const a = v.screenToPlate(e.clientX, e.clientY);
      const b = v.screenToPlate(e.clientX + 100, e.clientY);
      const k = a && b ? Math.abs(b.x - a.x) / 100 * 1.4 : 0.004;
      const cur = phase === 'aim' ? v.targetPos : v.cursorPos;
      touchStart.current = { x: e.clientX, y: e.clientY, cx: cur.x, cy: cur.y, k };
    } else if (phase === 'bat') doSwing();
    else if (phase === 'aim') { const p = v.screenToPlate(e.clientX, e.clientY); if (p) v.targetPos = p; }
  };
  const doSwing = () => {
    const v = viewRef.current;
    if (v?.humanSwing(swingModeRef.current) && settingsRef.current.vibration) navigator.vibrate?.(15);
  };
  const setSwingMode = (mm: SwingMode) => {
    swingModeRef.current = mm;
    setSwingModeState(mm);
    viewRef.current?.setSwingMode(mm, m.batter.bat.contact, m.batter.abilities.includes('avgHitter'));
  };
  const throwPitch = () => {
    const v = viewRef.current;
    if (!v || phase !== 'aim') return;
    const type = m.pitcher.pitches.some((p) => p.type === pitchType) ? pitchType : m.pitcher.pitches[0].type;
    const r = aimResolve.current;
    aimResolve.current = null;
    r?.({ type, target: { ...v.targetPos } });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (!v) return;
      if (e.key === 'Escape') { setMenu((x) => { pausedRef.current = !x; return !x; }); return; }
      const tgt = phase === 'aim' ? v.targetPos : v.cursorPos;
      const step = 0.04;
      if (e.key === 'ArrowLeft' || e.key === 'a') tgt.x = Math.max(-0.6, tgt.x - step);
      if (e.key === 'ArrowRight' || e.key === 'd') tgt.x = Math.min(0.6, tgt.x + step);
      if (e.key === 'ArrowUp' || e.key === 'w') tgt.y = Math.min(1.5, tgt.y + step);
      if (e.key === 'ArrowDown' || e.key === 's') tgt.y = Math.max(0.15, tgt.y - step);
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (phase === 'bat') doSwing(); else if (phase === 'aim') throwPitch(); }
      if (e.key === 'z') setSwingMode('meet');
      if (e.key === 'x') setSwingMode('power');
      if (e.key === 'c' && kind !== 'derby') setSwingMode('bunt');
      if (phase === 'aim' && /^[1-9]$/.test(e.key)) { const p = m.pitcher.pitches[Number(e.key) - 1]; if (p) setPitchType(p.type); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const exit = () => { alive.current = false; onExit(sumRef.current); };
  const sum = sumRef.current;

  if (noGL) {
    return (
      <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
        <h2>3D表示を開始できません</h2>
        <p className="muted">お使いのブラウザでWebGLが利用できないため、練習モードを表示できません。ハードウェアアクセラレーションを有効にするか、最新のブラウザをご利用ください。</p>
        <button className="btn" onClick={exit}>戻る</button>
      </div>
    );
  }

  const title = { derby: 'ホームラン競争', batting: 'バッティング練習', pitching: 'ピッチング練習', fielding: '守備練習', running: '走塁練習', tutorial: 'チュートリアル' }[kind];
  const stat = kind === 'derby' ? `HR ${sum.hr}本　アウト ${sum.outs}/${maxOuts}　最長 ${sum.longest}m`
    : kind === 'batting' || kind === 'tutorial' ? `${sum.attempts}球　安打 ${sum.hits}　HR ${sum.hr}`
    : kind === 'pitching' ? `${sum.attempts}球　ストライク率 ${sum.attempts ? Math.round((sum.strikes / sum.attempts) * 100) : 0}%　奪三振 ${sum.ks}　四死球 ${sum.walks}　被安打 ${sum.hits}`
    : kind === 'fielding' ? `投球 ${sum.attempts}　アウト ${sum.outs}　被安打 ${sum.hits}`
    : `盗塁 ${sum.steals}成功/${sum.caught}失敗　進塁 ${sum.extra}`;

  return (
    <div className="match" data-testid="drill-screen">
      <div ref={host} style={{ position: 'absolute', inset: 0 }} onPointerMove={onPointerMove} onPointerDown={onPointerDown} onPointerUp={(e) => { const was = touchStart.current; touchStart.current = null; if (e.pointerType !== 'mouse' && was && phase === 'bat') doSwing(); }} onPointerCancel={() => { touchStart.current = null; }} />
      <div className="hud">
        <div className="sb" style={{ minWidth: 0 }}>
          <div style={{ padding: '4px 8px' }}>
            <div className="gold-t" style={{ fontWeight: 900 }}>{title}</div>
            <div className="small-t" data-testid="drill-stat">{stat}</div>
            {kind !== 'derby' && <div className="small-t muted">B{count.b} S{count.s}　打者：{m.batter.name}　投手：{m.pitcher.name}</div>}
          </div>
        </div>
        <button className="btn ghost small menu-btn" onClick={() => { setMenu(true); pausedRef.current = true; }} data-testid="pause">Ⅱ メニュー</button>
        {banner && <div className="banner" data-testid="banner">{banner}</div>}
        {subtitle && <div className="subtitle" data-testid="subtitle">{subtitle}</div>}
        {kind === 'tutorial' && <div className="prompt" style={{ top: 'calc(126px + var(--safe-t))', transform: 'translate(-50%, 0)', maxWidth: '92vw', fontSize: 13, opacity: 0.95 }} data-testid="tutorial-step"><b>STEP {tutStep + 1}/{TUTORIAL_STEPS.length}</b><div>{TUTORIAL_STEPS[tutStep]}</div>
          <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
            <button className="btn small ghost" disabled={tutStep === 0} onClick={() => setTutStep(tutStep - 1)}>前へ</button>
            {tutStep < TUTORIAL_STEPS.length - 1 ? <button className="btn small" onClick={() => setTutStep(tutStep + 1)}>次へ</button> : <button className="btn small gold" onClick={() => { setSettings({ tutorialDone: true }); exit(); }} data-testid="tutorial-finish">完了</button>}
          </div></div>}
        {phase !== 'done' && (
          <div className="controls">
            <div className="ctl-group">
              {(phase === 'bat' || phase === 'idle') && (kind === 'batting' || kind === 'derby' || kind === 'tutorial') && (['meet', 'power', 'bunt'] as SwingMode[]).filter((x) => kind !== 'derby' || x !== 'bunt').map((mm) => (
                <button key={mm} className={`btn small ${swingMode === mm ? 'gold' : 'ghost'}`} onClick={() => setSwingMode(mm)} data-testid={`mode-${mm}`}>{mm === 'meet' ? 'ミート' : mm === 'power' ? '強振' : 'バント'}</button>
              ))}
              {phase === 'aim' && (
                <div className="pitch-sel">
                  <PitchDiagram p={m.pitcher} selected={pitchType} onSelect={setPitchType} size={Math.round(Math.max(150, Math.min(200, window.innerHeight * 0.3, window.innerWidth * 0.4)))} />
                  <div className="pitch-side"><button className="btn small" data-testid="pitch-auto" onClick={() => {
                    const v = viewRef.current; if (!v) return;
                    const c = cpuPitchChoice(m, m.rng, difficulty);
                    setPitchType(c.type); v.targetPos.x = c.target.x; v.targetPos.y = c.target.y;
                    setSubtitle(`配球おまかせ：${PITCH_NAMES[c.type]}`);
                  }}>配球おまかせ</button></div>
                </div>
              )}
              {kind === 'running' && m.s.bases[0] && !m.s.bases[1] && phase !== 'aim' && <button className="btn small" onClick={() => { stealReq.current = true; setSubtitle('次の投球で盗塁します'); }} data-testid="steal">盗塁する</button>}
              {phase === 'watch' && <button className="btn small ghost" onClick={() => viewRef.current?.skip()}>スキップ ▶▶</button>}
            </div>
            <div className="ctl-group">
              {(phase === 'bat' || phase === 'idle') && (kind === 'batting' || kind === 'derby' || kind === 'tutorial') && <button className="swing-btn" onPointerDown={(e) => { e.stopPropagation(); doSwing(); }} data-testid="swing">{swingMode === 'bunt' ? 'バント' : 'スイング'}</button>}
              {phase === 'aim' && <button className="swing-btn throw-btn" onPointerDown={(e) => { e.stopPropagation(); throwPitch(); }} data-testid="throw">投げる</button>}
            </div>
          </div>
        )}
        {prompt && (
          <div className="prompt" data-testid="prompt">
            {prompt.kind === 'throw' ? (
              <>
                <div style={{ marginBottom: 8 }}><b>{prompt.fielder}</b>が捕球！ 送球先は？</div>
                <div className="row" style={{ justifyContent: 'center' }}>
                  {[1, 2, 3, 4].map((b) => <button key={b} className={`btn small ${prompt.options.includes(b) ? (b === prompt.suggested ? 'gold' : '') : 'ghost'}`} onClick={() => promptResolve.current?.(b)}>{BASE_NAME[b]}</button>)}
                </div>
                <Countdown seconds={3.5} onDone={() => promptResolve.current?.(prompt.suggested)} />
              </>
            ) : (
              <>
                <div style={{ marginBottom: 8 }}>{prompt.text}</div>
                <div className="row" style={{ justifyContent: 'center' }}>
                  <button className="btn green" onClick={() => promptResolve.current?.(true)}>GO!</button>
                  <button className="btn red" onClick={() => promptResolve.current?.(false)}>ストップ</button>
                </div>
                <Countdown seconds={3} onDone={() => promptResolve.current?.(prompt.suggested)} />
              </>
            )}
          </div>
        )}
      </div>
      {menu && (
        <Modal title="ポーズ" onClose={() => { setMenu(false); pausedRef.current = false; }}>
          <div className="col">
            <button className="btn gold" onClick={() => { setMenu(false); pausedRef.current = false; }} data-testid="resume">続ける</button>
            <label className="f">投球スピード {Math.round(settings.pitchSpeed * 100)}%
              <input type="range" min={0.4} max={1} step={0.05} value={settings.pitchSpeed} onChange={(e) => setSettings({ pitchSpeed: Number(e.target.value) })} /></label>
            <label className="row small-t"><input type="checkbox" checked={settings.battingAssist} onChange={(e) => setSettings({ battingAssist: e.target.checked })} /> 打撃アシスト</label>
            <button className="btn red" onClick={exit} data-testid="drill-exit">練習を終了</button>
          </div>
        </Modal>
      )}
      {phase === 'done' && (
        <div className="modal-bg" style={{ background: 'rgba(0,0,0,.45)' }}>
          <div className="modal result-card" data-testid="result">
            <div className="center muted">{title} 終了</div>
            <div className="big-score">{kind === 'derby' ? `${sum.hr} 本` : stat}</div>
            {kind === 'derby' && <p className="center">最長 {sum.longest}m</p>}
            <button className="btn gold" style={{ width: '100%', marginTop: 12 }} onClick={exit} data-testid="result-continue">続ける</button>
          </div>
        </div>
      )}
    </div>
  );
}
