import { useCallback, useEffect, useRef, useState } from 'react';
import { Match, type MatchState } from '../core/match';
import { HeadlessPresenter, type HumanDefenseInput, type HumanOffenseInput, type Presenter, humanBatting, humanPitching, playStep } from '../core/engine';
import { cpuPitchChoice, type PitchChoice, type PitchResult } from '../core/ai';
import { Rng } from '../core/rng';
import { Grade, PitchDiagram } from './cards';
import type { SwingMode } from '../core/batting';
import type { PlayDeciders, PlayOutcome } from '../core/play';
import type { PitchTrajectory } from '../core/physics';
import { PITCH_NAMES, POS_LABEL, type PitchType, avg, era, fmt3, ipStr, trajOf } from '../core/types';
import { MatchView, webglAvailable } from '../game/view';
import { audio } from '../game/audio';
import { useGame } from './store';
import { Countdown, Logo, Modal } from './common';
import { keyAction, useGamepad, usePlayPointer } from './touch';
import { STADIUMS } from '../core/field';
import { WEATHER_LABEL, windLabel } from '../core/weather';

const WEATHER_ICON = { clear: '☀', cloudy: '☁', rain: '☂' } as const;

export interface MatchExit { finished: boolean; state: MatchState; suspended?: boolean }

interface Props {
  state: MatchState;
  title?: string;
  allowSuspend?: boolean;
  allowQuit?: boolean;
  onExit: (r: MatchExit) => void;
  onAutosave?: (s: MatchState) => void;
}

type Phase = 'intro' | 'idle' | 'bat' | 'pitchSelect' | 'pitching' | 'play' | 'manageOff' | 'manageDef' | 'over';
type PromptState = { kind: 'throw'; options: number[]; suggested: number; fielder: string } | { kind: 'advance'; text: string; suggested: boolean } | null;

const BASE_NAME = ['', '一塁', '二塁', '三塁', '本塁'];
const diagFor = () => Math.round(Math.max(150, Math.min(200, window.innerHeight * 0.3, window.innerWidth * 0.4)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function MatchScreen({ state, title, allowSuspend = true, allowQuit = true, onExit, onAutosave }: Props) {
  const { settings, setSettings } = useGame();
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<MatchView | null>(null);
  const matchRef = useRef<Match>(new Match(state));
  const alive = useRef(true);
  const [, setTick] = useState(0);
  const rerender = useCallback(() => setTick((t) => t + 1), []);
  const [phase, setPhase] = useState<Phase>('intro');
  const [banner, setBanner] = useState<{ text: string; small?: boolean } | null>(null);
  const [subtitle, setSubtitle] = useState<string>('');
  const [pitchInfo, setPitchInfo] = useState<string>('');
  const [menu, setMenu] = useState<null | 'main' | 'sub' | 'pitcher' | 'pr' | 'quit'>(null);
  const [prompt, setPrompt] = useState<PromptState>(null);
  const [swingMode, setSwingModeState] = useState<SwingMode>('meet');
  const [pitchType, setPitchType] = useState<PitchType>('FF');
  const [diagSize, setDiagSize] = useState(() => diagFor());
  useEffect(() => { const f = () => setDiagSize(diagFor()); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const [fast, setFast] = useState(false);
  const [noGL] = useState(() => !webglAvailable());
  const pausedRef = useRef(false);
  const waiters = useRef<{ resolve?: (v: unknown) => void }>({});
  const promptResolve = useRef<((v: number | boolean) => void) | null>(null);
  const stealReq = useRef<number | null>(null);
  const pendingPitch = useRef<PitchChoice | null>(null);
  const fastRef = useRef(false);
  fastRef.current = fast;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const m = matchRef.current;

  const showBanner = useCallback(async (text: string, ms = 1100, small = false) => {
    setBanner({ text, small });
    await sleep(ms);
    setBanner(null);
  }, []);

  const waitPause = async () => {
    while (pausedRef.current && alive.current) await sleep(100);
  };

  const waitUser = <T,>(): Promise<T> => new Promise<T>((res) => { waiters.current.resolve = res as (v: unknown) => void; });
  const resolveUser = (v: unknown) => { const r = waiters.current.resolve; waiters.current.resolve = undefined; r?.(v); };

  // ---------------- presenter ----------------
  const presenter = useRef<Presenter>(null!);
  presenter.current = {
    async offense(mt: Match): Promise<HumanOffenseInput> {
      const manager = mt.off.control === 'manager' && !humanBatting(mt);
      if (manager) {
        setPhase('manageOff');
        const r = await waitUser<HumanOffenseInput>();
        return r;
      }
      const steal = stealReq.current;
      stealReq.current = null;
      return { kind: 'normal', steal };
    },
    async defense(mt: Match): Promise<HumanDefenseInput> {
      if (humanPitching(mt)) {
        setPhase('pitchSelect');
        const v = viewRef.current!;
        v.showTarget = true;
        v.showCursor = false;
        if (settingsRef.current.camera === 'catcher') v.setCamera('catcher');
        const r = await waitUser<{ choice?: PitchChoice; ibb?: boolean; pickoff?: number }>();
        v.showTarget = false;
        if (r.choice) pendingPitch.current = r.choice;
        return { ibb: r.ibb, pickoff: r.pickoff ?? null };
      }
      if (mt.def.control === 'manager') {
        setPhase('manageDef');
        return await waitUser<HumanDefenseInput>();
      }
      return {};
    },
    async choosePitch(mt: Match): Promise<PitchChoice> {
      if (pendingPitch.current) { const c = pendingPitch.current; pendingPitch.current = null; return c; }
      return { type: mt.pitcher.pitches[0].type, target: { x: 0, y: 0.78 } };
    },
    async pitch(mt, traj, cpuSwing, hb, info) {
      const v = viewRef.current!;
      setPitchInfo('');
      setPhase(hb ? 'bat' : 'pitching');
      v.showCursor = hb;
      if (hb) { v.setSwingMode(swingModeRef.current, mt.batter.bat.contact, mt.batter.abilities.includes('avgHitter')); }
      const r = await v.playPitch(traj, cpuSwing, hb, info.steal);
      return r;
    },
    async pitchResult(mt, r: PitchResult, traj: PitchTrajectory, extra) {
      const v = viewRef.current!;
      v.pitchCall(r.call, traj);
      setPitchInfo(`${traj.speedKmh}km/h ${PITCH_NAMES[traj.type]}`);
      if (r.call === 'inplay') {
        audio.bat(Math.min(1, (r.contact?.ev ?? 120) / 170));
        return;
      }
      v.showCursor = false;
      const s = mt.s;
      let label = '';
      switch (r.call) {
        case 'ball': label = extra.text.startsWith('フォアボール') ? 'フォアボール' : 'ボール'; break;
        case 'called': case 'swinging': label = extra.text.includes('三振') ? '三振！' : 'ストライク'; audio.umpire(extra.text.includes('三振') ? 'k' : 'strike'); break;
        case 'foul': case 'buntfoul': label = extra.text.includes('失敗') ? 'スリーバント失敗' : 'ファウル'; audio.foulTip(); audio.umpire('foul'); break;
        case 'hbp': label = 'デッドボール'; audio.groan(); break;
      }
      if (r.contact && (r.call === 'foul' || r.call === 'buntfoul')) {
        audio.bat(0.4);
        await v.playFoul(r.contact);
      }
      if (extra.stealResult) {
        await v.animateThrowTo(extra.stealResult.from + 1, extra.stealResult.safe);
      }
      if (extra.text.includes('ワイルド') || extra.text.includes('パスボール') || extra.text.includes('振り逃げ')) setSubtitle(extra.text.trim());
      if (extra.text.includes('振り逃げ！')) { label = '振り逃げ！'; await v.animateThrowTo(1, true); }
      if (fastRef.current) return;
      if (label === '三振！' || label === '振り逃げ！' || label === 'フォアボール' || label === 'デッドボール' || label === 'スリーバント失敗') await showBanner(label, 900);
      else { setBanner({ text: label, small: true }); await sleep(label === 'ボール' ? 450 : 650); setBanner(null); }
      void s;
    },
    async play(mt, o: PlayOutcome) {
      const v = viewRef.current!;
      v.showCursor = false;
      setPhase('play');
      const speed = settingsRef.current.skipCutscenes || fastRef.current ? 2 : 1;
      await v.playTimeline(o.timeline, { speed, mt });
      setSubtitle(o.description);
      if (o.result === 'hr') {
        audio.announce(o.description);
        await showBanner('HOME RUN!!', fastRef.current ? 600 : 1800);
      } else if (['single', 'double', 'triple'].includes(o.result)) {
        await showBanner(o.result === 'single' ? 'HIT!' : o.result === 'double' ? 'TWO BASE!' : 'THREE BASE!', 900);
      } else if (o.result === 'dp') {
        await showBanner('ダブルプレー', 900);
      } else if (o.result === 'error') {
        await showBanner('エラー', 800);
      } else if (o.runs.length) {
        await showBanner(`${o.runs.length}点`, 800);
      } else await sleep(300);
      v.setCamera(v.baseCam === 'tv' ? 'tv' : humanPitchingNow() ? (settingsRef.current.camera === 'tv' ? 'tv' : 'catcher') : 'catcher');
    },
    async note(_mt, text) {
      setSubtitle(text);
      if (text.startsWith('ボーク')) audio.umpire('balk');
      if (!fastRef.current) await showBanner(text.split(' ')[0], 900);
    },
    async pickoff(_mt, base, out) {
      await viewRef.current!.animateThrowTo(base, !out);
      await showBanner(out ? '牽制アウト！' : '牽制', 700, !out);
    },
    async halfEnd(mt) {
      const s = mt.s;
      rerender();
      onAutosave?.(s);
      if (s.over) return;
      await showBanner('チェンジ', 900);
      await showBanner(`${s.inning}回${s.half === 'top' ? '表' : '裏'}`, 900, true);
    },
    deciders(mt): PlayDeciders | undefined {
      const st = settingsRef.current;
      const d: PlayDeciders = {};
      if (st.fieldingMode === 'manual' && mt.def.control === 'human' && !fastRef.current) {
        d.throwTarget = async (info) => {
          setPrompt({ kind: 'throw', options: info.options, suggested: info.suggested, fielder: POS_LABEL[info.fielder] });
          const r = await new Promise<number | boolean>((res) => { promptResolve.current = res; });
          setPrompt(null);
          return typeof r === 'number' ? r : info.suggested;
        };
      }
      if (st.runningMode === 'manual' && mt.off.control === 'human' && !fastRef.current) {
        d.advance = async (info) => {
          setPrompt({ kind: 'advance', text: info.kind === 'tagup' ? 'タッチアップする？' : '次の塁を狙う？', suggested: info.suggested });
          const r = await new Promise<number | boolean>((res) => { promptResolve.current = res; });
          setPrompt(null);
          return typeof r === 'boolean' ? r : info.suggested;
        };
      }
      return d.throwTarget || d.advance ? d : undefined;
    },
  };
  // CPU-controlled batting / pitching for the user's side (settings)
  useEffect(() => {
    m.s.settings.autoBat = settings.batMode === 'auto' || undefined;
    m.s.settings.autoPitch = settings.pitchMode === 'auto' || undefined;
  }, [m, settings.batMode, settings.pitchMode]);
  // weather preference (fixed for the match once the 3D scene is built) and wind on/off
  const weatherApplied = useRef(false);
  if (!weatherApplied.current) {
    weatherApplied.current = true;
    if (settings.weather !== 'auto' && !STADIUMS[m.s.settings.stadium]?.dome) m.s.settings.weather = settings.weather;
  }
  useEffect(() => { m.s.settings.noWind = !settings.wind || undefined; }, [m, settings.wind]);
  const humanPitchingNow = () => humanPitching(matchRef.current);
  const swingModeRef = useRef<SwingMode>('meet');

  // ---------------- lifecycle ----------------
  useEffect(() => {
    if (noGL || !host.current) return;
    alive.current = true;
    audio.unlock();
    audio.startCrowd();
    const v = new MatchView(host.current, {
      quality: settings.quality, time: m.s.settings.time, stadium: m.s.settings.stadium, weather: m.s.settings.weather,
      crowdColors: [m.s.home.colors.secondary, m.s.home.colors.primary, m.s.away.colors.secondary],
    });
    v.pitchSpeed = settings.pitchSpeed;
    v.battingAssist = settings.battingAssist;
    v.showLanding = settings.showLanding;
    v.baseCam = settings.camera;
    viewRef.current = v;
    v.events.onPlayEvent = (type, text) => { if (text && type !== 'out' && type !== 'safe') setSubtitle(text); };
    v.events.onContextChange = (ok) => {
      pausedRef.current = !ok;
      setSubtitle(ok ? '描画を復旧しました' : 'グラフィックの再初期化中です（自動で再開します）…');
    };
    (window as unknown as { __be3d?: unknown }).__be3d = { match: m, view: v };
    const run = async () => {
      v.setupAtBat(m);
      if (m.s.pitchesThisAB === 0 && m.s.inning === 1 && m.s.half === 'top' && m.s.outs === 0 && m.s.score.away === 0 && !settings.skipCutscenes) {
        v.intro(true);
        setPhase('intro');
        await showBanner(`${m.s.away.short} vs ${m.s.home.short}`, 1600, true);
        audio.umpire('playball');
        await showBanner('PLAY BALL!', 1300);
        v.intro(false);
      } else {
        v.setCamera(settings.camera === 'tv' ? 'tv' : 'catcher', true);
      }
      let lastBatter = '';
      while (alive.current && !m.s.over) {
        await waitPause();
        if (!alive.current) break;
        const involved = humanBatting(m) || humanPitching(m) || m.off.control === 'manager' || m.def.control === 'manager';
        if (fastRef.current && !involved) {
          await playStep(m, HeadlessPresenter);
          rerender();
          if (m.s.pitchesThisAB === 0) await sleep(10);
          continue;
        }
        if (!involved && m.s.settings.careerPlayerId && !fastRef.current) {
          // career: auto-skip innings where you are not involved
          await playStep(m, HeadlessPresenter);
          rerender();
          continue;
        }
        v.setupAtBat(m);
        if (m.batterId !== lastBatter && m.s.pitchesThisAB === 0) {
          lastBatter = m.batterId;
          if (!fastRef.current) audio.announce(`${m.s.half === 'top' ? '' : ''}${m.batter.number}番、${m.batter.name}`);
        }
        rerender();
        setPhase('idle');
        if (humanBatting(m) && !fastRef.current) await sleep(450);
        else await sleep(fastRef.current ? 50 : 250);
        try {
          await playStep(m, presenter.current);
        } catch (e) {
          console.error(e);
          setSubtitle('エラーが発生したためプレーをやり直します');
        }
        rerender();
        if (m.s.outs === 0 && m.s.balls === 0 && m.s.strikes === 0) onAutosave?.(m.s);
      }
      if (alive.current && m.s.over) {
        setPhase('over');
        v.showCursor = false;
        v.setCamera('field');
        audio.roar(0.8, 4);
        audio.fanfare();
        rerender();
      }
    };
    void run();
    const onHide = () => { if (document.hidden) onAutosave?.(m.s); };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      alive.current = false;
      document.removeEventListener('visibilitychange', onHide);
      resolveUser({});
      promptResolve.current?.(false);
      audio.stopCrowd();
      v.dispose();
      viewRef.current = null;
    };
  }, []); // eslint-disable-line

  // live settings
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.pitchSpeed = settings.pitchSpeed;
    v.battingAssist = settings.battingAssist;
    v.showLanding = settings.showLanding;
    v.baseCam = settings.camera;
    v.setQuality(settings.quality);
  }, [settings]);

  // ---------------- input ----------------
  const pointer = usePlayPointer({
    view: () => viewRef.current,
    batting: () => phase === 'bat' || (phase === 'idle' && humanBatting(m)),
    aiming: () => phase === 'pitchSelect',
    canSwing: () => phase === 'bat',
    swing: () => doSwing(),
    touchSwing: () => settingsRef.current.touchSwing,
    sensitivity: () => settingsRef.current.touchSensitivity,
    onFirstInput: () => audio.unlock(),
  });

  const doSwing = (mode?: SwingMode) => {
    const v = viewRef.current;
    if (!v) return;
    if (v.humanSwing(mode ?? swingModeRef.current) && settingsRef.current.vibration) navigator.vibrate?.(15);
  };
  const setSwingMode = (mm: SwingMode) => {
    swingModeRef.current = mm;
    setSwingModeState(mm);
    const v = viewRef.current;
    if (v) v.setSwingMode(mm, m.batter.bat.contact, m.batter.abilities.includes('avgHitter'));
  };
  const autoPitch = () => {
    const v = viewRef.current;
    if (!v || phase !== 'pitchSelect') return;
    const c = cpuPitchChoice(m, new Rng((Date.now() ^ (m.s.pitchesThisAB * 7919)) >>> 0), m.s.settings.difficulty);
    setPitchType(c.type);
    v.targetPos.x = c.target.x;
    v.targetPos.y = c.target.y;
    setSubtitle(`配球おまかせ：${PITCH_NAMES[c.type]}・コースを設定しました`);
  };
  const throwPitch = () => {
    const v = viewRef.current;
    if (!v || phase !== 'pitchSelect') return;
    const ars = m.pitcher.pitches.find((p) => p.type === pitchType) ? pitchType : m.pitcher.pitches[0].type;
    resolveUser({ choice: { type: ars, target: { ...v.targetPos } } });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (!v) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const act = keyAction(e, settingsRef.current.keys);
      if (act === 'pause') { setMenu((x) => (x ? null : 'main')); pausedRef.current = !menu; return; }
      const step = 0.04;
      const batting = phase === 'bat' || (phase === 'idle' && humanBatting(m));
      const tgt = batting ? v.cursorPos : phase === 'pitchSelect' ? v.targetPos : null;
      if (tgt) {
        if (act === 'left') tgt.x = Math.max(-0.6, tgt.x - step);
        if (act === 'right') tgt.x = Math.min(0.6, tgt.x + step);
        if (act === 'up') tgt.y = Math.min(1.5, tgt.y + step);
        if (act === 'down') tgt.y = Math.max(0.15, tgt.y - step);
      }
      if (act === 'swing') {
        e.preventDefault();
        if (phase === 'bat') doSwing();
        else if (phase === 'pitchSelect') throwPitch();
      }
      if (act === 'meet') setSwingMode('meet');
      if (act === 'power') setSwingMode('power');
      if (act === 'bunt') setSwingMode('bunt');
      if (phase === 'pitchSelect' && /^[1-9]$/.test(e.key)) {
        const p = m.pitcher.pitches[Number(e.key) - 1];
        if (p) setPitchType(p.type);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useGamepad({
    move: (dx, dy) => {
      const v = viewRef.current; if (!v) return;
      const batting = phase === 'bat' || (phase === 'idle' && humanBatting(m));
      const t = batting ? v.cursorPos : phase === 'pitchSelect' ? v.targetPos : null;
      if (t) { t.x = Math.max(-0.6, Math.min(0.6, t.x + dx)); t.y = Math.max(0.15, Math.min(1.5, t.y + dy)); }
    },
    swing: () => { if (phase === 'bat') doSwing(); else if (phase === 'pitchSelect') throwPitch(); },
    pause: () => { setMenu((x) => (x ? null : 'main')); pausedRef.current = !menu; },
    mode: (mm) => setSwingMode(mm),
  });

  const openMenu = (which: typeof menu) => { setMenu(which); pausedRef.current = !!which; };
  const closeMenu = () => { setMenu(null); pausedRef.current = false; };

  const finish = (suspended: boolean) => {
    alive.current = false;
    onExit({ finished: m.s.over, state: m.s, suspended });
  };

  if (noGL) {
    return (
      <div className="screen" data-testid="nogl" style={{ alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
        <h2>3D表示を開始できません</h2>
        <p className="muted">お使いのブラウザまたは端末でWebGLが無効になっています。<br />最新のChrome / Safari / Edge / Firefoxをご利用いただくか、ブラウザ設定でハードウェアアクセラレーションを有効にしてください。</p>
        <p className="muted">試合はシミュレーションで進めることができます。</p>
        <div className="row">
          <button className="btn gold" onClick={async () => { const { simulateMatch } = await import('../core/engine'); const s = await simulateMatch(m.s); onExit({ finished: true, state: s }); }}>試合をシミュレート</button>
          {allowQuit && <button className="btn ghost" onClick={() => onExit({ finished: false, state: m.s })}>戻る</button>}
        </div>
      </div>
    );
  }

  const s = m.s;
  const hb = humanBatting(m);
  const hp = humanPitching(m);
  const batter = m.batter;
  const pitcher = m.pitcher;
  const bs = batter.season.bat;
  const ps = pitcher.season.pit;
  const offTg = m.off;
  const defTg = m.def;

  return (
    <div className={`match ${settings.leftHanded ? 'lefty' : ''}`} style={{ ['--btn-scale' as string]: settings.buttonScale }} data-testid="match-screen">
      <div ref={host} style={{ position: 'absolute', inset: 0 }} onPointerMove={pointer.onPointerMove} onPointerDown={pointer.onPointerDown} onPointerUp={pointer.onPointerUp} onPointerCancel={pointer.onPointerCancel} onLostPointerCapture={pointer.onLostPointerCapture} data-testid="play-area" />
      <div className="hud">
        {/* scoreboard */}
        <div className="sb" data-testid="scoreboard">
          <div className="teams">
            <span className="row" style={{ gap: 4 }}><Logo logo={s.away.logo} size={18} />{s.away.short}</span><span className="score" data-testid="score-away">{s.score.away}</span>
            <span className="row" style={{ gap: 4 }}><Logo logo={s.home.logo} size={18} />{s.home.short}</span><span className="score" data-testid="score-home">{s.score.home}</span>
          </div>
          <div className="inn"><span>{s.inning}</span><span>{s.half === 'top' ? '▲' : '▼'}</span></div>
          <div className="diamond" aria-label="走者">
            <i className={s.bases[1] ? 'on' : ''} style={{ left: 16, top: 2 }} />
            <i className={s.bases[2] ? 'on' : ''} style={{ left: 4, top: 14 }} />
            <i className={s.bases[0] ? 'on' : ''} style={{ left: 28, top: 14 }} />
          </div>
          <div className="count" data-testid="count">
            <span>B</span><span>{[0, 1, 2].map((i) => <i key={i} className={`dot ${i < s.balls ? 'b' : ''}`} />)}</span>
            <span>S</span><span>{[0, 1].map((i) => <i key={i} className={`dot ${i < s.strikes ? 's' : ''}`} />)}</span>
            <span>O</span><span>{[0, 1].map((i) => <i key={i} className={`dot ${i < s.outs ? 'o' : ''}`} />)}</span>
          </div>
        </div>
        <div className="pinfo">
          <div><span className="muted">打</span> <b>{batter.number} {batter.name}</b></div>
          <div className="muted">{batter.isPitcher ? '投手' : POS_LABEL[offTg.pos[batter.id] ?? batter.pos]} {fmt3(avg(bs))} {bs.HR}本 {bs.RBI}点</div>
          <div className="hud-grades" data-testid="batter-grades"><span>弾<b className="gold-t">{trajOf(batter)}</b></span><span>ミ<Grade v={batter.bat.contact} size={15} /></span><span>パ<Grade v={batter.bat.power} size={15} /></span><span>走<Grade v={batter.bat.speed} size={15} /></span></div>
          <div style={{ marginTop: 4 }}><span className="muted">投</span> <b>{pitcher.name}</b> <span className="muted">{defTg.pitches[pitcher.id] ?? 0}球</span></div>
          <div className="muted">防{era(ps).toFixed(2)} 疲労{Math.round(m.pitcherFatigue() * 100)}%</div>
          {pitcher.pit && <div className="hud-grades"><span><b>{pitcher.pit.velocity}</b>km</span><span>コ<Grade v={pitcher.pit.control} size={15} /></span><span>ス<Grade v={pitcher.pit.stamina} size={15} /></span></div>}
          {pitchInfo && <div className="gold-t" data-testid="pitch-info">{pitchInfo}</div>}
          <div className="wx muted" data-testid="weather">
            {STADIUMS[s.settings.stadium]?.dome ? 'ドーム' : WEATHER_ICON[s.settings.weather ?? 'clear'] + ' ' + WEATHER_LABEL[s.settings.weather ?? 'clear']}
            {' ／ 風 '}{windLabel(s.settings.noWind ? undefined : s.settings.wind, !!STADIUMS[s.settings.stadium]?.dome)}
          </div>
        </div>
        <button className="btn ghost small menu-btn" onClick={() => openMenu('main')} data-testid="pause">Ⅱ メニュー</button>
        {banner && <div className={`banner ${banner.small ? 'small' : ''}`} data-testid="banner">{banner.text}</div>}
        {subtitle && phase !== 'over' && <div className="subtitle" data-testid="subtitle">{subtitle}</div>}

        {/* controls */}
        {phase !== 'over' && (
          <div className="controls">
            <div className="ctl-group">
              {(hb && (phase === 'bat' || phase === 'idle')) && (
                <>
                  {(['meet', 'power', 'bunt'] as SwingMode[]).map((mm) => (
                    <button key={mm} className={`btn small ${swingMode === mm ? 'gold' : 'ghost'}`} onClick={() => setSwingMode(mm)} data-testid={`mode-${mm}`}>
                      {mm === 'meet' ? 'ミート' : mm === 'power' ? '強振' : 'バント'}
                    </button>
                  ))}
                  {s.bases[0] && !s.bases[1] && <button className="btn small ghost" onClick={() => { stealReq.current = 1; setSubtitle('次の投球で盗塁します'); }}>盗塁</button>}
                  {s.bases[1] && !s.bases[2] && <button className="btn small ghost" onClick={() => { stealReq.current = 2; setSubtitle('次の投球で三盗します'); }}>三盗</button>}
                </>
              )}
              {phase === 'pitchSelect' && (
                <div className="pitch-sel">
                  <PitchDiagram p={pitcher} selected={pitchType} onSelect={setPitchType} size={diagSize} />
                  <div className="pitch-side">
                  <button className="btn small" onClick={autoPitch} data-testid="pitch-auto">配球おまかせ</button>
                  {(s.bases[0] || s.bases[1]) && <button className="btn small ghost" onClick={() => resolveUser({ pickoff: s.bases[0] ? 1 : 2 })}>牽制</button>}
                  {s.balls === 0 && s.strikes === 0 && <button className="btn small ghost" onClick={() => resolveUser({ ibb: true })}>敬遠</button>}
                  </div>
                </div>
              )}
              {phase === 'manageOff' && (
                <div className="pitch-list">
                  <span className="muted small-t" style={{ width: '100%' }}>監督の指示：</span>
                  {([['normal', '打て'], ['meet', 'ミート打ち'], ['power', '強振'], ['wait', '待て'], ['bunt', 'バント'], ['hitrun', 'エンドラン']] as [HumanOffenseInput['kind'], string][]).map(([k, l]) => (
                    <button key={k} className="btn small" onClick={() => resolveUser({ kind: k })} data-testid={`order-${k}`}>{l}</button>
                  ))}
                  {s.bases[0] && !s.bases[1] && <button className="btn small" onClick={() => resolveUser({ kind: 'normal', steal: 1 })}>盗塁</button>}
                  {s.bases[1] && !s.bases[2] && <button className="btn small" onClick={() => resolveUser({ kind: 'normal', steal: 2 })}>三盗</button>}
                  <button className="btn small ghost" onClick={() => openMenu('sub')}>代打</button>
                </div>
              )}
              {phase === 'manageDef' && (
                <div className="pitch-list">
                  <span className="muted small-t" style={{ width: '100%' }}>守備の指示：</span>
                  <button className="btn small" onClick={() => resolveUser({})} data-testid="order-continue">任せる</button>
                  {s.balls === 0 && s.strikes === 0 && <button className="btn small" onClick={() => resolveUser({ ibb: true })}>敬遠</button>}
                  {(s.bases[0] || s.bases[1]) && <button className="btn small" onClick={() => resolveUser({ pickoff: s.bases[0] ? 1 : 2 })}>牽制</button>}
                  <button className="btn small ghost" onClick={() => openMenu('pitcher')}>投手交代</button>
                </div>
              )}
              {phase === 'play' && <button className="btn small ghost" onClick={() => viewRef.current?.skip()} data-testid="skip">スキップ ▶▶</button>}
              {!hb && !hp && phase !== 'manageOff' && phase !== 'manageDef' && (
                <button className={`btn small ${fast ? 'gold' : 'ghost'}`} onClick={() => setFast(!fast)} data-testid="fast">{fast ? '早送り中' : '早送り'}</button>
              )}
            </div>
            <div className="ctl-group">
              {hb && (phase === 'bat' || phase === 'idle') && (
                <button className="swing-btn" onPointerDown={(e) => { e.stopPropagation(); doSwing(); }} data-testid="swing">{swingMode === 'bunt' ? 'バント' : 'スイング'}</button>
              )}
              {phase === 'pitchSelect' && (
                <button className="swing-btn throw-btn" onPointerDown={(e) => { e.stopPropagation(); throwPitch(); }} data-testid="throw">投げる</button>
              )}
            </div>
          </div>
        )}
        {prompt && (
          <div className="prompt" data-testid="prompt">
            {prompt.kind === 'throw' ? (
              <>
                <div style={{ marginBottom: 8 }}><b>{prompt.fielder}</b>が捕球！ 送球先は？</div>
                <div className="row" style={{ justifyContent: 'center' }}>
                  {[1, 2, 3, 4].map((b) => (
                    <button key={b} className={`btn small ${prompt.options.includes(b) ? (b === prompt.suggested ? 'gold' : '') : 'ghost'}`} onClick={() => promptResolve.current?.(b)}>{BASE_NAME[b]}</button>
                  ))}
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
        {phase === 'bat' || (phase === 'idle' && hb) ? (
          <div className="subtitle" style={{ top: 'auto', bottom: 'calc(64px + var(--safe-b))', opacity: 0.8, fontSize: 12 }}>指でバットを動かし、芯（白い輪）に球が来たら指を離してスイング（PC：マウスで動かしクリック）・{swingMode === 'meet' ? 'ミート' : swingMode === 'power' ? '強振' : 'バント'}</div>
        ) : null}
      </div>

      {menu === 'main' && (
        <Modal title="ポーズ" onClose={closeMenu}>
          <div className="col">
            <button className="btn gold" onClick={closeMenu} data-testid="resume">試合に戻る</button>
            {(offTg.control !== 'cpu' || defTg.control !== 'cpu') && !s.settings.careerPlayerId && (
              <>
                {offTg.control !== 'cpu' && <button className="btn" onClick={() => setMenu('sub')}>代打を送る</button>}
                {offTg.control !== 'cpu' && s.bases.some(Boolean) && <button className="btn" onClick={() => setMenu('pr')}>代走を送る</button>}
                {defTg.control !== 'cpu' && <button className="btn" onClick={() => setMenu('pitcher')}>投手交代</button>}
              </>
            )}
            <button className="btn" onClick={() => { const v = viewRef.current; if (v) { const next = v.baseCam === 'tv' ? 'catcher' : 'tv'; setSettings({ camera: next }); } closeMenu(); }}>カメラ切替（{settings.camera === 'tv' ? 'センター' : 'バックネット'}）</button>
            {viewRef.current?.hasReplay && <button className="btn" onClick={async () => { setMenu(null); await viewRef.current?.replay(); viewRef.current?.setCamera(settings.camera === 'tv' ? 'tv' : 'catcher'); pausedRef.current = false; }}>リプレイ（スロー）</button>}
            <div className="panel" style={{ margin: 0 }}>
              <label className="f">投球スピード {Math.round(settings.pitchSpeed * 100)}%
                <input type="range" min={0.4} max={1} step={0.05} value={settings.pitchSpeed} onChange={(e) => setSettings({ pitchSpeed: Number(e.target.value) })} />
              </label>
              <label className="row small-t"><input type="checkbox" checked={settings.battingAssist} onChange={(e) => setSettings({ battingAssist: e.target.checked })} /> 打撃アシスト</label>
              <label className="row small-t"><input type="checkbox" checked={settings.fieldingMode === 'manual'} onChange={(e) => setSettings({ fieldingMode: e.target.checked ? 'manual' : 'auto' })} /> 手動守備（送球先を選ぶ）</label>
              <label className="row small-t"><input type="checkbox" checked={settings.runningMode === 'manual'} onChange={(e) => setSettings({ runningMode: e.target.checked ? 'manual' : 'auto' })} /> 手動走塁（進塁を判断）</label>
              <label className="row small-t"><input type="checkbox" checked={settings.skipCutscenes} onChange={(e) => setSettings({ skipCutscenes: e.target.checked })} /> 演出を短縮</label>
            </div>
            <button className="btn ghost" onClick={() => { setFast(true); closeMenu(); }}>残りを早送り（自動進行）</button>
            {allowSuspend && <button className="btn ghost" onClick={() => { finish(true); }} data-testid="suspend">中断して保存</button>}
            {allowQuit && <button className="btn red" onClick={() => setMenu('quit')} data-testid="quit">試合をやめる</button>}
          </div>
        </Modal>
      )}
      {menu === 'quit' && (
        <Modal title="試合をやめますか？" onClose={() => setMenu('main')} actions={<>
          <button className="btn ghost" onClick={() => setMenu('main')}>キャンセル</button>
          <button className="btn red" onClick={() => finish(false)} data-testid="quit-yes">やめる</button>
        </>}>
          <p>この試合の結果は記録されません。</p>
        </Modal>
      )}
      {menu === 'sub' && (
        <Modal title="代打" onClose={() => setMenu('main')}>
          <p className="muted small-t">現在の打者：{batter.name}（{fmt3(avg(batter.season.bat))}）</p>
          <div className="col">
            {m.available(offTg, offTg.bench).map((id) => {
              const p = m.p(id);
              return <button key={id} className="btn small ghost" onClick={() => { m.pinchHit(id); viewRef.current?.setupAtBat(m); rerender(); closeMenu(); }}>{p.number} {p.name}　ミ{Math.floor(p.bat.contact)} パ{Math.floor(p.bat.power)} 走{Math.floor(p.bat.speed)}</button>;
            })}
            {m.available(offTg, offTg.bench).length === 0 && <p className="muted">控え選手がいません</p>}
          </div>
        </Modal>
      )}
      {menu === 'pr' && (
        <Modal title="代走" onClose={() => setMenu('main')}>
          {s.bases.map((rid, i) => rid ? (
            <div key={i} className="panel">
              <div>{BASE_NAME[i + 1]}：{m.p(rid).name}（走{Math.floor(m.p(rid).bat.speed)}）</div>
              <div className="row" style={{ marginTop: 6 }}>
                {m.available(offTg, offTg.bench).map((id) => (
                  <button key={id} className="btn small ghost" onClick={() => { m.pinchRun(i + 1, id); viewRef.current?.setupAtBat(m); rerender(); closeMenu(); }}>{m.p(id).name} 走{Math.floor(m.p(id).bat.speed)}</button>
                ))}
              </div>
            </div>
          ) : null)}
        </Modal>
      )}
      {menu === 'pitcher' && (
        <Modal title="投手交代" onClose={() => setMenu('main')}>
          <p className="muted small-t">現在：{pitcher.name}　{defTg.pitches[pitcher.id] ?? 0}球　疲労{Math.round(m.pitcherFatigue() * 100)}%</p>
          <div className="col">
            {m.available(defTg, defTg.bullpen).map((id) => {
              const p = m.p(id);
              return <button key={id} className="btn small ghost" onClick={() => { m.changePitcher(id); viewRef.current?.setupAtBat(m); rerender(); closeMenu(); }}>{p.name}（{p.role === 'CL' ? '抑' : p.role === 'SP' ? '先' : '中'}）{p.pit!.velocity}km 制{Math.floor(p.pit!.control)} 疲労{Math.round(p.fatigue)}</button>;
            })}
          </div>
        </Modal>
      )}
      {phase === 'over' && <ResultCard m={m} title={title} onContinue={() => finish(false)} />}
    </div>
  );
}

function ResultCard({ m, title, onContinue }: { m: Match; title?: string; onContinue: () => void }) {
  const s = m.s;
  const winnerName = s.winner === 'tie' ? '引き分け' : s.winner ? `${s[s.winner].name} の勝利！` : '';
  const innings = Math.max(s.away.line.length, s.home.line.length);
  const rec = s.record;
  const pname = (id?: string) => (id ? m.p(id)?.name : '-');
  const top = (side: 'away' | 'home') => Object.entries(s[side].bat).sort((a, b) => (b[1].H * 2 + b[1].HR * 4 + b[1].RBI) - (a[1].H * 2 + a[1].HR * 4 + a[1].RBI)).slice(0, 3);
  return (
    <div className="modal-bg" style={{ background: 'rgba(0,0,0,.45)' }}>
      <div className="modal result-card" data-testid="result">
        <div className="center muted">{title ?? '試合終了'}</div>
        <div className="big-score">{s.score.away} - {s.score.home}</div>
        <div className="center gold-t" style={{ fontWeight: 900, fontSize: 20 }}>{winnerName}</div>
        <div className="tablewrap" style={{ marginTop: 10 }}>
          <table className="t">
            <thead><tr><th></th>{Array.from({ length: innings }, (_, i) => <th key={i}>{i + 1}</th>)}<th>R</th><th>H</th><th>E</th></tr></thead>
            <tbody>
              {(['away', 'home'] as const).map((side) => (
                <tr key={side}><td>{s[side].short}</td>{Array.from({ length: innings }, (_, i) => <td key={i}>{s[side].line[i] === undefined ? '' : s[side].line[i] < 0 ? 'X' : s[side].line[i]}</td>)}<td><b>{s.score[side]}</b></td><td>{s[side].H}</td><td>{s[side].E}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small-t">勝：{pname(rec.winP)}　敗：{pname(rec.loseP)}{rec.saveP ? `　S：${pname(rec.saveP)}` : ''}</p>
        <div className="grid2">
          {(['away', 'home'] as const).map((side) => (
            <div key={side} className="small-t">
              <b>{s[side].short}</b>
              {top(side).map(([id, b]) => <div key={id}>{m.p(id)?.name}　{b.AB}-{b.H}{b.HR ? ` ${b.HR}HR` : ''}{b.RBI ? ` ${b.RBI}打点` : ''}</div>)}
              {Object.entries(s[side].pit).filter(([, p]) => p.NP > 0).map(([id, p]) => <div key={id} className="muted">{m.p(id)?.name} {ipStr(p.OUTS)}回 {p.SO}K {p.R}失点</div>)}
            </div>
          ))}
        </div>
        <button className="btn gold" style={{ width: '100%', marginTop: 12 }} onClick={onContinue} data-testid="result-continue">続ける</button>
      </div>
    </div>
  );
}
