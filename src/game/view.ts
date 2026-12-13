// Main 3D match view: renders the ballpark and players, plays back pitches and play timelines.
import * as THREE from 'three';
import { envOf, type Weather } from '../core/weather';
import { STADIUMS, BASES, DEFAULT_SPOTS, sprayAngle, horizDist } from '../core/field';
import type { Match, MatchState, TeamGame } from '../core/match';
import { type PitchTrajectory, ZONE, positionAt, type Sample, simulateBattedBall } from '../core/physics';
import type { ContactResult, SwingInput, SwingMode } from '../core/batting';
import { batGeom, batterSide, cursorRadius } from '../core/batting';
import type { ActorTrack, Timeline } from '../core/play';
import type { FieldPos, Player, TimeOfDay } from '../core/types';
import { PlayerModel, type Anim } from './player3d';
import { QUALITY, type QualityProfile, buildStadium, skyFor, type Stadium } from './stadium';
import { audio } from './audio';
import { drawLogo } from './textures';

const TRAIL_N = 14;

export type QualityKey = 'low' | 'medium' | 'high' | 'ultra';
export type CamMode = 'catcher' | 'pitcher' | 'tv' | 'play' | 'hr' | 'intro' | 'replay' | 'field' | 'free';

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export function detectQuality(): QualityKey {
  const ua = navigator.userAgent;
  const mobile = /iPhone|iPad|iPod|Android/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const cores = navigator.hardwareConcurrency ?? 4;
  if (mobile) return cores >= 6 ? 'medium' : 'low';
  return cores >= 8 ? 'high' : 'medium';
}

const SWING_LAG = 0.13; // seconds from button press until the bat reaches the hitting zone
const WINDUP = 1.05; // real seconds

interface PitchPlayback {
  kind: 'pitch';
  traj: PitchTrajectory;
  t: number; // sim seconds since release (negative during windup)
  wind: number; // real seconds elapsed in windup
  cpuSwing: SwingInput | null;
  human: boolean;
  swing: SwingInput | null;
  swingStart: number | null;
  steal: number | null;
  resolve: (s: SwingInput | null) => void;
  done: boolean;
  contactHappened: boolean;
}
interface TimelinePlayback {
  kind: 'timeline';
  tl: Timeline;
  t: number;
  speed: number;
  resolve: () => void;
  firedEvents: Set<number>;
  fielderMap: Map<string, PlayerModel>;
  runnerMap: Map<string, PlayerModel>;
  replay: boolean;
}

export interface ViewEvents {
  onPlayEvent?: (type: string, text?: string) => void;
  onContextChange?: (ok: boolean) => void;
}

export class MatchView {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  tvCam: THREE.PerspectiveCamera;
  stadium!: Stadium;
  container: HTMLElement;
  quality: QualityProfile;
  qualityKey: QualityKey;
  autoQuality: boolean;
  models = new Map<string, PlayerModel>();
  umpire: PlayerModel;
  ball: THREE.Mesh;
  ballShadow: THREE.Mesh;
  trail: THREE.Line;
  trailPts: THREE.Vector3[] = [];
  landing: THREE.Mesh;
  zone: THREE.LineSegments;
  cursor: THREE.Group;
  cursorSweet: THREE.Mesh;
  cursorRing: THREE.Mesh;
  target: THREE.Mesh;
  pitchSpeed = 0.7;
  battingAssist = true;
  showLanding = true;
  camMode: CamMode = 'catcher';
  baseCam: 'catcher' | 'tv' = 'catcher';
  private camPos = new THREE.Vector3(0, 1.6, 4.2);
  private camLook = new THREE.Vector3(0, 1.0, -18);
  private camFov = 45;
  private desiredPos = new THREE.Vector3();
  private desiredLook = new THREE.Vector3();
  private desiredFov = 45;
  private raf = 0;
  private last = 0;
  private time = 0;
  private running = true;
  private playback: PitchPlayback | TimelinePlayback | null = null;
  private lastTimeline: Timeline | null = null;
  private frames = 0;
  private fpsT = 0;
  fps = 60;
  // input state (plate-plane coordinates)
  cursorPos = { x: 0, y: 0.78 };
  targetPos = { x: 0, y: 0.78 };
  swingMode: SwingMode = 'meet';
  showCursor = false;
  showTarget = false;
  cursorRadiusM = 0.13;
  events: ViewEvents = {};
  state: MatchState | null = null;
  defenseIds: Partial<Record<FieldPos, string>> = {};
  batterId = '';
  private onVis = () => {
    if (document.hidden) { this.running = false; audio.suspend(); }
    else if (!this.running) { this.running = true; audio.resume(); this.last = performance.now(); this.loop(); }
  };
  private ro: ResizeObserver;
  onDeck: PlayerModel | null = null;
  private slow = 1;
  disposed = false;

  constructor(container: HTMLElement, opts: { quality: 'auto' | QualityKey; time: TimeOfDay; stadium: number; crowdColors: string[]; weather?: Weather }) {
    this.container = container;
    this.autoQuality = opts.quality === 'auto';
    this.qualityKey = opts.quality === 'auto' ? detectQuality() : opts.quality;
    this.quality = QUALITY[this.qualityKey];
    this.renderer = new THREE.WebGLRenderer({ antialias: this.quality.antialias, powerPreference: 'high-performance' });
    this.antialiasAtStart = this.quality.antialias;
    this.fieldTexAtStart = this.quality.fieldTex;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.className = 'game-canvas';
    // WebGL context loss (GPU reset, backgrounded tab on mobile): pause, then resume when restored
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.events.onContextChange?.(false);
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.applyQuality(this.qualityKey);
      this.events.onContextChange?.(true);
      if (!this.running && !document.hidden) { this.running = true; this.last = performance.now(); this.loop(); }
    });
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
    this.tvCam = new THREE.PerspectiveCamera(14, 16 / 9, 1, 2000);
    const st = STADIUMS[opts.stadium] ?? STADIUMS[0];
    const weather = opts.weather ?? 'clear';
    this.stadium = buildStadium(st, opts.time, this.quality, opts.crowdColors, weather);
    this.scene.add(this.stadium.group);
    const sky = skyFor(opts.time, weather, !!st.dome);
    this.scene.fog = new THREE.Fog(sky.fog, weather === 'rain' && !st.dome ? 140 : 300, weather === 'rain' && !st.dome ? 700 : 1400);
    this.renderer.toneMappingExposure = opts.time === 'night' ? 1.05 : 1.0;
    // umpire
    this.umpire = new PlayerModel({ primary: '#222', secondary: '#111', accent: '#fff' }, { role: 'umpire' });
    this.umpire.addTo(this.scene);
    this.umpire.setPos(0, 2.1);
    this.umpire.faceAngle(0);
    this.umpire.setAnim('umpire');
    // ball
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 10), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, emissive: '#444444' }));
    this.ball.castShadow = true;
    this.ball.visible = false;
    this.scene.add(this.ball);
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.08, 12), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.35, depthWrite: false }));
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.visible = false;
    this.scene.add(this.ballShadow);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 3), 3));
    tg.setDrawRange(0, 0);
    this.trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45 }));
    this.trail.frustumCulled = false;
    this.scene.add(this.trail);
    this.landing = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.9, 24), new THREE.MeshBasicMaterial({ color: '#ffeb3b', transparent: true, opacity: 0.8, depthWrite: false }));
    this.landing.rotation.x = -Math.PI / 2;
    this.landing.position.y = 0.05;
    this.landing.visible = false;
    this.scene.add(this.landing);
    // strike zone frame (at plate front, z=0)
    const zg = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(ZONE.left, ZONE.bottom, 0), new THREE.Vector3(ZONE.right, ZONE.bottom, 0),
      new THREE.Vector3(ZONE.right, ZONE.bottom, 0), new THREE.Vector3(ZONE.right, ZONE.top, 0),
      new THREE.Vector3(ZONE.right, ZONE.top, 0), new THREE.Vector3(ZONE.left, ZONE.top, 0),
      new THREE.Vector3(ZONE.left, ZONE.top, 0), new THREE.Vector3(ZONE.left, ZONE.bottom, 0),
    ]);
    this.zone = new THREE.LineSegments(zg, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthTest: false }));
    this.zone.renderOrder = 10;
    this.zone.visible = false;
    this.scene.add(this.zone);
    // batting cursor
    this.cursor = new THREE.Group();
    // bat-shaped meet cursor: translucent bat body + bright sweet-spot ring (geometry rebuilt per batter / mode)
    this.cursorRing = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#8fd3ff', transparent: true, opacity: 0.42, depthTest: false, side: THREE.DoubleSide }));
    this.cursorSweet = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.0, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }));
    this.cursor.add(this.cursorRing, this.cursorSweet);
    this.cursor.renderOrder = 11;
    this.cursorRing.renderOrder = 11;
    this.cursorSweet.renderOrder = 11;
    this.cursor.visible = false;
    this.scene.add(this.cursor);
    this.target = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.05, 24), new THREE.MeshBasicMaterial({ color: '#4dd0ff', depthTest: false, side: THREE.DoubleSide }));
    this.target.renderOrder = 12;
    this.target.visible = false;
    this.scene.add(this.target);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    document.addEventListener('visibilitychange', this.onVis);
    this.setCamera('catcher', true);
    this.last = performance.now();
    this.loop();
  }

  /** antialiasing is fixed when the WebGL context is created */
  readonly antialiasAtStart: boolean;

  setQuality(q: 'auto' | QualityKey) {
    this.autoQuality = q === 'auto';
    this.applyQuality(q === 'auto' ? detectQuality() : q);
  }

  /**
   * Apply a quality level live: render resolution, shadows (on/off + map size), crowd density,
   * big-screen live feed, player-model LOD distance. Field texture resolution and antialiasing
   * need a new WebGL context and take effect from the next match (see needsRestartFor).
   */
  applyQuality(key: QualityKey) {
    const prevShadows = this.quality.shadows;
    this.qualityKey = key;
    this.quality = QUALITY[key];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio));
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.stadium.applyQuality(this.quality);
    if (prevShadows !== this.quality.shadows) {
      // materials must recompile when shadow maps are switched
      this.scene.traverse((o) => {
        const mm = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mm)) mm.forEach((x) => { x.needsUpdate = true; }); else if (mm) mm.needsUpdate = true;
      });
    }
    this.resize();
  }

  /** which settings of `key` only take effect after restarting the match */
  needsRestartFor(key: QualityKey): string[] {
    const q = QUALITY[key];
    const out: string[] = [];
    if (q.antialias !== this.antialiasAtStart) out.push('アンチエイリアス');
    if (q.fieldTex !== this.fieldTexAtStart) out.push('フィールドのテクスチャ解像度');
    return out;
  }
  readonly fieldTexAtStart: number;

  /** current render stats (for the performance overlay / tests) */
  stats() {
    const info = this.renderer.info;
    return { fps: Math.round(this.fps), quality: this.qualityKey, calls: info.render.calls, triangles: info.render.triangles, geometries: info.memory.geometries, textures: info.memory.textures, crowd: this.stadium.crowdCount(), pixelRatio: this.renderer.getPixelRatio() };
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------- models ----------------
  model(p: Player, tg: TeamGame, role: 'fielder' | 'batter' | 'catcher' | 'pitcher' | 'runner' = 'fielder'): PlayerModel {
    let m = this.models.get(p.id);
    const wantCatcher = role === 'catcher';
    if (m && (m as PlayerModel & { isCatcher?: boolean }).isCatcher !== wantCatcher) {
      m.dispose();
      this.models.delete(p.id);
      m = undefined;
    }
    if (!m) {
      m = new PlayerModel({ primary: tg.colors.primary, secondary: tg.colors.secondary, accent: tg.colors.accent }, {
        number: p.number, name: p.name, appearance: p.appearance, lefty: p.throws === 'L', role: wantCatcher ? 'catcher' : role,
      });
      (m as PlayerModel & { isCatcher?: boolean }).isCatcher = wantCatcher;
      m.addTo(this.scene);
      this.models.set(p.id, m);
    }
    m.root.visible = true;
    m.shadow.visible = true;
    return m;
  }

  /** Position everyone for the current at-bat. */
  setupAtBat(mt: Match) {
    const s = mt.s;
    this.state = s;
    const used = new Set<string>();
    const def = mt.def;
    const spots = mt.defense();
    this.defenseIds = {};
    for (const d of spots) {
      const m = this.model(d.player, def, d.pos === 'C' ? 'catcher' : 'fielder');
      used.add(d.player.id);
      this.defenseIds[d.pos] = d.player.id;
      m.removeBat();
      m.setHelmet(d.pos === 'C', '#222');
      m.giveGlove(d.pos === 'C' ? '#3a2a1a' : '#8a5a2b');
      m.lefty = d.player.throws === 'L';
      if (d.pos === 'P') {
        m.setPos(0, -18.44 + 0.3);
        m.faceAngle(Math.PI);
        m.setAnim('idle');
        m.root.position.y = 0.25;
      } else if (d.pos === 'C') {
        m.setPos(0, 1.8);
        m.faceAngle(Math.PI);
        m.setAnim('crouch');
        m.root.position.y = -0.24;
      } else {
        m.setPos(d.spot.x, d.spot.z);
        m.face(0, 0);
        m.setAnim('ready');
        m.root.position.y = 0;
      }
    }
    // batter
    const b = mt.batter;
    const side = batterSide(b, mt.pitcher.throws);
    const bm = this.model(b, mt.off, 'batter');
    used.add(b.id);
    this.batterId = b.id;
    bm.removeGlove();
    bm.lefty = side === 'L';
    bm.giveBat();
    bm.setHelmet(true, mt.off.colors.secondary);
    bm.setPos(side === 'R' ? -0.78 : 0.78, -0.05);
    bm.root.position.y = 0;
    bm.faceAngle(side === 'R' ? -Math.PI / 2 : Math.PI / 2);
    bm.setAnim('stance');
    // runners
    s.bases.forEach((id, i) => {
      if (!id) return;
      const p = mt.p(id);
      const rm = this.model(p, mt.off, 'runner');
      used.add(id);
      rm.removeBat(); rm.removeGlove();
      rm.setHelmet(true, mt.off.colors.secondary);
      const bp = BASES[i + 1];
      const nx = BASES[(i + 2) % 4];
      const lead = 2.8;
      const dx = (nx.x - bp.x) / 27.43;
      const dz = (nx.z - bp.z) / 27.43;
      rm.setPos(bp.x + dx * lead, bp.z + dz * lead);
      rm.root.position.y = 0;
      rm.face(0, -18);
      rm.setAnim('ready');
    });
    // on-deck batter
    const nd = mt.onDeck();
    if (!used.has(nd.id)) {
      const om = this.model(nd, mt.off, 'batter');
      used.add(nd.id);
      om.removeGlove(); om.giveBat(); om.setHelmet(true, mt.off.colors.secondary);
      const sx = mt.offSide === 'home' ? 11 : -11;
      om.setPos(sx, 6);
      om.root.position.y = 0;
      om.face(0, 0);
      om.setAnim('idle');
      this.onDeck = om;
    }
    // bullpen arms warming (defense bullpen)
    const pen = mt.available(def, def.bullpen).slice(0, 1);
    for (const id of pen) {
      const p = mt.p(id);
      const pm = this.model(p, def, 'fielder');
      used.add(id);
      const st = STADIUMS[s.settings.stadium] ?? STADIUMS[0];
      const sx = mt.defSide === 'home' ? 1 : -1;
      const along = (sx < 0 ? st.lf : st.rf) - 28;
      pm.setPos(sx * (along / Math.SQRT2 + 11 / Math.SQRT2), -along / Math.SQRT2 + 11 / Math.SQRT2);
      pm.root.position.y = 0.2;
      pm.faceAngle(sx > 0 ? Math.PI * 0.75 : -Math.PI * 0.75);
      pm.giveGlove();
      pm.setAnim('idle');
    }
    for (const [id, m] of this.models) {
      if (!used.has(id)) { m.root.visible = false; m.shadow.visible = false; }
      else m.update(0.016, true);
    }
    // umpire works from the slot on the batter's side so the catcher-view camera sees the zone
    this.umpire.setPos(side === 'R' ? -0.62 : 0.62, 2.0);
    this.umpire.setAnim('umpire');
    this.ball.visible = false;
    this.ballShadow.visible = false;
    this.landing.visible = false;
    this.trailPts = [];
    this.setTrail();
    this.cursorRadiusM = cursorRadius(b.bat.contact, this.swingMode, b.abilities.includes('avgHitter'));
    this.batSide = side;
    this.batContact = b.bat.contact;
    this.batAvg = b.abilities.includes('avgHitter');
    this.rebuildBatCursor();
    this.drawScoreboard(mt);
    this.drawScreen(mt);
    audio.chantOn = mt.offSide === 'home';
  }

  setSwingMode(m: SwingMode, contact: number, avgHitter: boolean) {
    this.swingMode = m;
    this.cursorRadiusM = cursorRadius(contact, m, avgHitter);
    this.batContact = contact;
    this.batAvg = avgHitter;
    this.rebuildBatCursor();
  }

  private batSide: 'L' | 'R' = 'R';
  private batContact = 50;
  private batAvg = false;
  /** Rebuild the bat-shaped cursor so it matches the hit-detection geometry exactly. */
  private rebuildBatCursor() {
    const g = batGeom(this.batContact, this.swingMode, this.batAvg, this.batSide);
    const sh = new THREE.Shape();
    const t0 = -g.tip;
    const t1 = g.handle;
    const rB = g.R; // barrel
    const rH = g.R * 0.72; // handle end (drawn slightly thinner, hit area uses g.R)
    sh.moveTo(t0, -rB);
    sh.lineTo(t1, -rH);
    sh.absarc(t1, 0, rH, -Math.PI / 2, Math.PI / 2, false);
    sh.lineTo(t0, rB);
    sh.absarc(t0, 0, rB, Math.PI / 2, Math.PI * 1.5, false);
    this.cursorRing.geometry.dispose();
    this.cursorRing.geometry = new THREE.ShapeGeometry(sh, 16);
    this.cursorRing.rotation.z = Math.atan2(g.uy, g.ux);
    // in local space +x points along the bat toward the handle
    this.cursorSweet.scale.setScalar(g.R * 0.75);
  }

  // ---------------- camera ----------------
  setCamera(mode: CamMode, instant = false) {
    this.camMode = mode;
    if (mode === 'catcher') {
      this.desiredPos.set(0, 3.7, 6.6);
      this.desiredLook.set(0, -3.0, -14);
      this.desiredFov = 29;
    } else if (mode === 'pitcher') {
      this.desiredPos.set(0.6, 2.4, -23.5);
      this.desiredLook.set(0, 0.9, 0);
      this.desiredFov = 38;
    } else if (mode === 'tv') {
      this.desiredPos.set(1.8, 8.5, -118);
      this.desiredLook.set(0, 1.0, 0);
      this.desiredFov = 9.5;
    } else if (mode === 'field') {
      this.desiredPos.set(0, 32, 30);
      this.desiredLook.set(0, 0, -40);
      this.desiredFov = 50;
    }
    if (instant) {
      this.camPos.copy(this.desiredPos);
      this.camLook.copy(this.desiredLook);
      this.camFov = this.desiredFov;
    }
  }

  private updateCamera(dt: number) {
    const pb = this.playback;
    if (this.camMode === 'intro') {
      const a = this.time * 0.25;
      this.desiredPos.set(Math.sin(a) * 75, 34, -45 + Math.cos(a) * 75);
      this.desiredLook.set(0, 0, -40);
      this.desiredFov = 50;
    } else if ((this.camMode === 'play' || this.camMode === 'hr' || this.camMode === 'replay') && pb && pb.kind === 'timeline') {
      const bp = this.ball.position;
      const d = horizDist(bp);
      if (this.camMode === 'hr') {
        const phi = sprayAngle(bp);
        this.desiredPos.set(Math.sin(phi) * (d * 0.55) + 14 * Math.cos(phi), 10 + bp.y * 0.4, -Math.cos(phi) * d * 0.55 + 14 * Math.sin(phi));
        this.desiredLook.copy(bp);
        this.desiredFov = 40;
      } else if (this.camMode === 'replay') {
        const phi = sprayAngle(bp);
        this.desiredPos.set(Math.sin(phi + 0.5) * Math.max(10, d - 18), 3 + bp.y * 0.6, -Math.cos(phi + 0.5) * Math.max(10, d - 18));
        this.desiredLook.copy(bp);
        this.desiredFov = 38;
      } else {
        // broadcast-style high camera behind home following the ball
        const k = Math.min(1, d / 100);
        this.desiredPos.set(bp.x * 0.25, 14 + k * 22 + bp.y * 0.25, 22 - k * 10);
        this.desiredLook.set(bp.x * 0.85, Math.min(bp.y, 12) * 0.5, Math.min(-6, bp.z * 0.9));
        this.desiredFov = 46 - k * 8;
      }
    } else if (this.camMode === 'catcher' && pb && pb.kind === 'pitch') {
      this.desiredPos.set(0, 3.7, 6.6);
      this.desiredLook.set(0, -3.0, -14);
    }
    const k = 1 - Math.exp(-dt * (this.camMode === 'play' ? 4 : this.camMode === 'hr' ? 3 : 6));
    this.camPos.lerp(this.desiredPos, k);
    this.camLook.lerp(this.desiredLook, k);
    this.camFov += (this.desiredFov - this.camFov) * k;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    if (Math.abs(this.camera.fov - this.camFov) > 0.01) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  // ---------------- main loop ----------------
  contextLost = false;
  private loop = () => {
    if (!this.running || this.disposed) return;
    if (this.contextLost) { this.raf = requestAnimationFrame(this.loop); return; }
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > 0.1) dt = 0.1;
    this.time += dt;
    this.frames++;
    this.fpsT += dt;
    if (this.fpsT >= 1) {
      this.fps = this.frames / this.fpsT;
      this.frames = 0;
      this.fpsT = 0;
      this.adaptQuality();
    }
    this.step(dt * this.slow);
    this.updateCamera(dt);
    if (this.frames % 10 === 0) {
      // distance LOD for player models (zoomed cameras see further at full detail)
      const lodBase = { low: 30, medium: 45, high: 60, ultra: 85 }[this.qualityKey];
      const lodDist = lodBase * (40 / Math.max(10, this.camera.fov));
      for (const m of this.models.values()) m.setLod(m.root.position.distanceTo(this.camera.position) > lodDist);
    }
    this.stadium.update(this.time, dt);
    if (this.quality.bigScreen && this.stadium.hasScreen && this.frames % 3 === 0) {
      this.tvCam.position.set(-3, 2.2, -10);
      this.tvCam.lookAt(0, 1.2, 0);
      const vis = this.zone.visible;
      const cv = this.cursor.visible;
      this.zone.visible = false; this.cursor.visible = false;
      this.renderer.setRenderTarget(this.stadium.screen.target);
      this.renderer.render(this.scene, this.tvCam);
      this.renderer.setRenderTarget(null);
      this.zone.visible = vis; this.cursor.visible = cv;
    }
    this.renderer.render(this.scene, this.camera);
  };

  private lowFpsCount = 0;
  private adaptQuality() {
    if (!this.autoQuality) return;
    if (this.fps < 28) this.lowFpsCount++;
    else this.lowFpsCount = Math.max(0, this.lowFpsCount - 1);
    if (this.lowFpsCount >= 3) {
      this.lowFpsCount = 0;
      const order: QualityKey[] = ['low', 'medium', 'high', 'ultra'];
      const i = order.indexOf(this.qualityKey);
      if (i > 0) this.applyQuality(order[i - 1]);
    }
  }

  private step(dt: number) {
    const pb = this.playback;
    if (pb?.kind === 'pitch') this.stepPitch(pb, dt);
    else if (pb?.kind === 'timeline') this.stepTimeline(pb, dt);
    // cursor visuals
    this.cursor.visible = this.showCursor;
    this.zone.visible = this.showCursor || this.showTarget;
    if (this.showCursor) {
      this.cursor.position.set(this.cursorPos.x, this.cursorPos.y, 0.05);
    }
    this.target.visible = this.showTarget;
    if (this.showTarget) this.target.position.set(this.targetPos.x, this.targetPos.y, 0.04);
    for (const m of this.models.values()) if (m.root.visible) m.update(dt);
    this.umpire.update(dt);
    // ball shadow
    if (this.ball.visible) {
      this.ballShadow.visible = true;
      this.ballShadow.position.set(this.ball.position.x, 0.03, this.ball.position.z);
    } else this.ballShadow.visible = false;
  }

  // ---------------- pitch playback ----------------
  playPitch(traj: PitchTrajectory, cpuSwing: SwingInput | null, human: boolean, steal: number | null): Promise<SwingInput | null> {
    return new Promise((resolve) => {
      this.playback = { kind: 'pitch', traj, t: -0.0001, wind: 0, cpuSwing, human, swing: null, swingStart: null, steal, resolve, done: false, contactHappened: false };
      this.trailPts = []; this.setTrail();
      if (this.camMode !== 'catcher' && this.camMode !== 'pitcher' && this.camMode !== 'tv') this.setCamera(this.baseCam === 'tv' ? 'tv' : 'catcher');
      const bm = this.models.get(this.batterId);
      if (cpuSwing?.mode === 'bunt' && bm) bm.setAnim('bunt');
    });
  }

  /** Called by UI when the human presses swing */
  humanSwing(mode: SwingMode): boolean {
    const pb = this.playback;
    if (!pb || pb.kind !== 'pitch' || !pb.human || pb.swingStart !== null) return false;
    if (pb.wind < WINDUP * 0.75) return false; // too early
    const t = pb.t;
    pb.swingStart = t;
    pb.swing = { mode, cursor: { ...this.cursorPos }, timingError: t + SWING_LAG - pb.traj.crossT };
    const bm = this.models.get(this.batterId);
    if (bm) bm.setAnim(mode === 'bunt' ? 'bunt' : 'swing', 0);
    audio.whoosh();
    return true;
  }

  private stepPitch(pb: PitchPlayback, dt: number) {
    const pitcher = this.defenseIds.P ? this.models.get(this.defenseIds.P) : undefined;
    const catcher = this.defenseIds.C ? this.models.get(this.defenseIds.C) : undefined;
    const bm = this.models.get(this.batterId);
    if (pb.wind < WINDUP) {
      pb.wind += dt;
      const u = Math.min(1, pb.wind / WINDUP) * 0.8;
      pitcher?.setAnim('windup', u);
      if (pb.wind >= WINDUP) {
        this.ball.visible = true;
      }
      // runners take a lead / steal start
      if (pb.steal && pb.wind > WINDUP * 0.5 && this.state) {
        const id = this.state.bases[pb.steal - 1];
        const rm = id ? this.models.get(id) : undefined;
        if (rm) {
          rm.setAnim('run');
          const from = BASES[pb.steal];
          const to = BASES[(pb.steal + 1) % 4];
          const u2 = Math.min(1, (pb.wind - WINDUP * 0.5) * 0.25);
          rm.setPos(from.x + (to.x - from.x) * (0.1 + u2 * 0.4), from.z + (to.z - from.z) * (0.1 + u2 * 0.4));
          rm.face(to.x, to.z);
        }
      }
      return;
    }
    if (pb.contactHappened) return;
    const sdt = dt * this.pitchSpeed;
    pb.t += sdt;
    const p = positionAt(pb.traj.samples, pb.t);
    pitcher?.setAnim('windup', Math.min(1, 0.8 + pb.t * 1.2));
    this.ball.position.set(p.x, p.y, p.z);
    this.pushTrail(p);
    // steal runner continues
    if (pb.steal && this.state) {
      const id = this.state.bases[pb.steal - 1];
      const rm = id ? this.models.get(id) : undefined;
      if (rm) {
        const from = BASES[pb.steal];
        const to = BASES[(pb.steal + 1) % 4];
        const u2 = Math.min(0.85, 0.5 + pb.t * 0.4);
        rm.setPos(from.x + (to.x - from.x) * u2, from.z + (to.z - from.z) * u2);
      }
    }
    // assist: cursor drifts toward the ball's path
    if (pb.human && this.battingAssist && pb.swingStart === null && pb.t > 0.12) {
      const k = 1 - Math.exp(-sdt * 2.2);
      this.cursorPos.x += (pb.traj.cross.x - this.cursorPos.x) * k * 0.5;
      this.cursorPos.y += (pb.traj.cross.y - this.cursorPos.y) * k * 0.5;
    }
    // CPU swing animation timing
    if (!pb.human && pb.cpuSwing && pb.swingStart === null) {
      const start = pb.traj.crossT + pb.cpuSwing.timingError - SWING_LAG;
      if (pb.t >= start) {
        pb.swingStart = pb.t;
        if (pb.cpuSwing.mode !== 'bunt') { bm?.setAnim('swing', 0); audio.whoosh(); }
      }
    }
    if (pb.swingStart !== null && bm && bm.anim === 'swing') {
      bm.param = Math.min(1, (pb.t - pb.swingStart) / (SWING_LAG * 2.2));
    }
    const swing = pb.human ? pb.swing : pb.cpuSwing;
    const contactT = pb.swingStart !== null ? pb.swingStart + SWING_LAG : Infinity;
    // resolve: at contact time if swinging (engine decides contact), or after the ball is in the mitt
    if (!pb.done && swing && pb.t >= Math.max(contactT, pb.traj.crossT - 0.05) && pb.t >= contactT) {
      // engine judges; if a miss, the ball continues to the catcher
      pb.done = true;
      pb.resolve(swing);
    }
    if (pb.t >= pb.traj.crossT + 0.03 && catcher && !pb.contactHappened) {
      catcher.setAnim('crouch');
    }
    const end = pb.traj.samples[pb.traj.samples.length - 1].t;
    if (pb.t >= Math.min(end, pb.traj.crossT + 0.06)) {
      if (!pb.contactHappened && this.ball.visible && pb.t < pb.traj.crossT + 0.12) {
        // into the mitt
        this.ball.position.set(pb.traj.cross.x * 0.6, Math.max(0.3, pb.traj.cross.y), 1.0);
      }
      if (!pb.done) {
        pb.done = true;
        pb.resolve(pb.human ? pb.swing : pb.cpuSwing);
      }
      if (pb.t > pb.traj.crossT + 0.35 && !pb.contactHappened) {
        this.playback = null;
        if (bm && bm.anim !== 'stance') bm.setAnim('stance');
      }
    }
  }

  /** Called after the engine resolved the pitch (to animate the call). */
  pitchCall(call: string, _traj: PitchTrajectory) {
    const pb = this.playback;
    if (pb && pb.kind === 'pitch') {
      pb.contactHappened = call === 'inplay';
    }
    if (call === 'inplay' || call === 'foul' || call === 'buntfoul') return;
    if (call === 'called' || call === 'swinging') {
      this.umpire.setAnim('strikeCall');
      setTimeout(() => this.umpire.setAnim('umpire'), 900);
    }
    audio.mitt();
  }

  /** Short foul-ball flight after contact */
  playFoul(c: ContactResult): Promise<void> {
    const f = simulateBattedBall(c.start, c.velocity, c.spin, STADIUMS[this.state?.settings.stadium ?? 0] ?? STADIUMS[0], 2.2, this.state ? envOf(this.state.settings) : undefined);
    const tl: Timeline = { duration: Math.min(1.6, f.endT), ball: f.samples, actors: [], events: [{ t: 0.05, type: 'foul' }] };
    const keep = this.camMode;
    return this.playTimelineKeepCam(tl).then(() => { this.setCamera(keep === 'play' ? this.baseCam : keep); });
  }

  private playTimelineKeepCam(tl: Timeline): Promise<void> {
    return new Promise((resolve) => {
      this.playback = { kind: 'timeline', tl, t: 0, speed: 1, resolve, firedEvents: new Set(), fielderMap: new Map(), runnerMap: new Map(), replay: false };
      this.ball.visible = true;
    });
  }

  private setTrail() {
    const attr = this.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.trailPts.forEach((v, i) => attr.setXYZ(i, v.x, v.y, v.z));
    attr.needsUpdate = true;
    this.trail.geometry.setDrawRange(0, this.trailPts.length);
  }

  private pushTrail(p: { x: number; y: number; z: number }) {
    this.trailPts.push(new THREE.Vector3(p.x, p.y, p.z));
    if (this.trailPts.length > TRAIL_N) this.trailPts.shift();
    this.setTrail();
  }

  // ---------------- timeline playback ----------------
  playTimeline(tl: Timeline, opts: { speed?: number; replay?: boolean; mt?: Match } = {}): Promise<void> {
    return new Promise((resolve) => {
      tl.ball.sort((a, b) => a.t - b.t);
      const fielderMap = new Map<string, PlayerModel>();
      const runnerMap = new Map<string, PlayerModel>();
      for (const a of tl.actors) {
        const m = this.models.get(a.id);
        if (!m) continue;
        if (a.kind === 'fielder') fielderMap.set(a.id, m);
        else {
          runnerMap.set(a.id, m);
          m.removeBat();
        }
      }
      this.playback = { kind: 'timeline', tl, t: 0, speed: opts.speed ?? 1, resolve, firedEvents: new Set(), fielderMap, runnerMap, replay: !!opts.replay };
      this.lastTimeline = tl;
      const hr = tl.events.some((e) => e.type === 'homerun');
      if (opts.replay) this.setCamera('replay');
      else this.setCamera(hr ? 'hr' : 'play');
      if (tl.landing && this.showLanding && !hr) {
        this.landing.visible = true;
        this.landing.position.set(tl.landing.x, 0.05, tl.landing.z);
      }
      this.ball.visible = true;
      this.trailPts = []; this.setTrail();
    });
  }

  skip() {
    const pb = this.playback;
    if (pb?.kind === 'timeline') pb.t = pb.tl.duration;
  }

  private stepTimeline(pb: TimelinePlayback, dt: number) {
    pb.t += dt * pb.speed;
    const tl = pb.tl;
    // ball
    if (tl.ball.length) {
      const p = positionAt(tl.ball, pb.t);
      this.ball.position.set(p.x, p.y, p.z);
      if (pb.t < tl.ball[tl.ball.length - 1].t) this.pushTrail(p);
    }
    // actors
    for (const a of tl.actors) {
      const m = a.kind === 'fielder' ? pb.fielderMap.get(a.id) : pb.runnerMap.get(a.id);
      if (!m) continue;
      this.applyTrack(m, a, pb.t, a.kind === 'fielder');
    }
    // events
    tl.events.forEach((e, i) => {
      if (pb.firedEvents.has(i) || e.t > pb.t) return;
      pb.firedEvents.add(i);
      if (pb.replay) return;
      this.onTimelineEvent(e.type, e.text);
    });
    if (this.landing.visible && tl.landing && pb.t > tl.landing.t + 0.4) this.landing.visible = false;
    if (pb.t >= tl.duration) {
      this.playback = null;
      this.landing.visible = false;
      this.trailPts = [];
      this.setTrail();
      pb.resolve();
    }
  }

  private onTimelineEvent(type: string, text?: string) {
    switch (type) {
      case 'contact': break;
      case 'catch': audio.glove(); if (text) audio.roar(0.7); break;
      case 'field': audio.glove(); break;
      case 'throw': audio.whoosh(); break;
      case 'out': audio.glove(); audio.umpire('out'); break;
      case 'safe': audio.umpire('safe'); break;
      case 'score': audio.roar(0.6); this.stadium.setExcite(0.7); setTimeout(() => this.stadium.setExcite(0.15), 2500); break;
      case 'homerun': audio.roar(1, 5); audio.fanfare(); this.stadium.setExcite(1.2); setTimeout(() => this.stadium.setExcite(0.15), 6000); break;
      case 'error': audio.groan(); break;
      case 'wall': audio.roar(0.5); break;
      case 'foul': audio.foulTip(); break;
    }
    this.events.onPlayEvent?.(type, text);
  }

  private applyTrack(m: PlayerModel, a: ActorTrack, t: number, fielder: boolean) {
    const k = a.keys;
    if (!k.length) return;
    let i = 0;
    while (i < k.length - 1 && k[i + 1].t <= t) i++;
    const cur = k[i];
    const next = k[Math.min(i + 1, k.length - 1)];
    let x = cur.x;
    let z = cur.z;
    let anim: Anim = cur.anim as Anim;
    if (next !== cur && t >= cur.t) {
      const u = Math.min(1, (t - cur.t) / Math.max(1e-3, next.t - cur.t));
      x = cur.x + (next.x - cur.x) * u;
      z = cur.z + (next.z - cur.z) * u;
      const moving = Math.hypot(next.x - cur.x, next.z - cur.z) > 0.05;
      anim = (moving ? next.anim : cur.anim) as Anim;
      if (moving) m.face(next.x, next.z);
    }
    if (t < k[0].t) { x = k[0].x; z = k[0].z; anim = k[0].anim as Anim; }
    m.setPos(x, z);
    m.root.position.y = 0;
    if (m.anim !== anim) m.setAnim(anim);
    if (fielder && (anim === 'ready' || anim === 'field' || anim === 'catch' || anim === 'cover')) {
      m.face(this.ball.position.x, this.ball.position.z);
    }
  }

  replay(): Promise<void> {
    if (!this.lastTimeline) return Promise.resolve();
    this.slow = 0.5;
    return this.playTimeline(this.lastTimeline, { replay: true }).then(() => { this.slow = 1; });
  }
  get hasReplay() { return !!this.lastTimeline; }

  /** Simple steal / pickoff throw animation */
  async animateThrowTo(base: number, safe: boolean): Promise<void> {
    const bp = BASES[base % 4];
    const from = new THREE.Vector3(0, 1.4, 1.0);
    const samples: Sample[] = [];
    const d = Math.hypot(bp.x - from.x, bp.z - from.z);
    const dur = d / 34;
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      samples.push({ t: u * dur, x: from.x + (bp.x - from.x) * u, y: 1.4 + Math.sin(u * Math.PI) * 1.2 - 0.3 * u, z: from.z + (bp.z - from.z) * u });
    }
    const tl: Timeline = { duration: dur + 1.0, ball: samples, actors: [], events: [{ t: dur, type: safe ? 'safe' : 'out', text: safe ? 'セーフ！' : 'アウト！' }] };
    await this.playTimeline(tl);
    this.setCamera(this.baseCam);
  }

  intro(on: boolean) {
    this.setCamera(on ? 'intro' : this.baseCam === 'tv' ? 'tv' : 'catcher', !on);
  }

  // ---------------- input mapping ----------------
  /** Map client coordinates to plate-plane coordinates (meters) */
  screenToPlate(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const hit = new THREE.Vector3();
    if (!rc.ray.intersectPlane(plane, hit)) return null;
    return { x: Math.max(-0.6, Math.min(0.6, hit.x)), y: Math.max(0.15, Math.min(1.5, hit.y)) };
  }

  // ---------------- scoreboard ----------------
  drawScoreboard(mt: Match) {
    const s = mt.s;
    const { ctx, tex, canvas } = this.stadium.scoreboard;
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#0a0f0a';
    ctx.fillRect(0, 0, W, H);
    ctx.font = 'bold 30px sans-serif';
    ctx.textBaseline = 'middle';
    const innings = Math.max(s.settings.innings, s.inning, 9);
    const cols = Math.min(innings, 12);
    const x0 = 210;
    const cw = (W - x0 - 200) / cols;
    ctx.fillStyle = '#ffd54f';
    for (let i = 0; i < cols; i++) { ctx.textAlign = 'center'; ctx.fillText(String(i + 1), x0 + cw * (i + 0.5), 40); }
    ['R', 'H', 'E'].forEach((l, i) => ctx.fillText(l, W - 170 + i * 60, 40));
    const rows: [TeamGame, number][] = [[s.away, 100], [s.home, 160]];
    for (const [tg, y] of rows) {
      drawLogo(ctx, tg.logo, 40, y, 44);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(tg.short, 72, y);
      ctx.textAlign = 'center';
      for (let i = 0; i < cols; i++) {
        const v = tg.line[i];
        ctx.fillStyle = '#ffffff';
        if (v !== undefined) ctx.fillText(v < 0 ? 'X' : String(v), x0 + cw * (i + 0.5), y);
      }
      const side = tg === s.away ? 'away' : 'home';
      ctx.fillStyle = '#ffeb3b';
      ctx.fillText(String(s.score[side]), W - 170, y);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(tg.H), W - 110, y);
      ctx.fillText(String(tg.E), W - 50, y);
    }
    // count lights
    const light = (label: string, n: number, max: number, color: string, y: number) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      ctx.fillText(label, 40, y);
      for (let i = 0; i < max; i++) {
        ctx.beginPath();
        ctx.arc(90 + i * 40, y, 13, 0, Math.PI * 2);
        ctx.fillStyle = i < n ? color : '#263026';
        ctx.fill();
      }
    };
    light('B', s.balls, 3, '#4caf50', 250);
    light('S', s.strikes, 2, '#ffc107', 300);
    light('O', s.outs, 2, '#f44336', 350);
    const b = mt.batter;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText(`${b.number}  ${b.name}`, 300, 280);
    const bs = mt.off.bat[b.id];
    ctx.font = '28px sans-serif';
    ctx.fillStyle = '#9fe0ff';
    ctx.fillText(`今日 ${bs ? `${bs.AB}打数${bs.H}安打` : '-'}　今季 打率${b.season.bat.AB ? (b.season.bat.H / b.season.bat.AB).toFixed(3).replace(/^0/, '') : '---'} ${b.season.bat.HR}本`, 300, 330);
    ctx.fillStyle = '#ffd54f';
    ctx.fillText(`投手 ${mt.pitcher.name}  ${mt.def.pitches[mt.pitcher.id] ?? 0}球`, 300, 380);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText(`${s.inning}回${s.half === 'top' ? '表' : '裏'}`, 40, 420);
    tex.needsUpdate = true;
  }

  drawScreen(mt: Match, big?: string) {
    if (this.quality.bigScreen) return;
    const { ctx, tex, canvas } = this.stadium.screen.textTex;
    const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
    g.addColorStop(0, '#0b2a5b');
    g.addColorStop(1, '#03142c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    if (big) {
      ctx.font = '900 64px sans-serif';
      ctx.fillStyle = '#ffeb3b';
      ctx.fillText(big, canvas.width / 2, canvas.height / 2);
    } else {
      const b = mt.batter;
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('NOW BATTING', canvas.width / 2, 50);
      ctx.font = '900 92px sans-serif';
      ctx.fillText(String(b.number), canvas.width / 2, 130);
      ctx.font = 'bold 36px sans-serif';
      ctx.fillText(b.name, canvas.width / 2, 210);
    }
    tex.needsUpdate = true;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVis);
    this.ro.disconnect();
    for (const m of this.models.values()) m.dispose();
    this.models.clear();
    this.stadium.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.renderer.domElement.remove();
    this.playback = null;
  }
}

export const DEFAULT_FIELD_SPOTS = DEFAULT_SPOTS;
