// Articulated low-poly player model with procedural, blended animations.
import * as THREE from 'three';
import type { Appearance } from '../core/types';
import { numberTexture } from './textures';

export type Anim =
  | 'idle' | 'ready' | 'run' | 'jog' | 'field' | 'catch' | 'dive' | 'jump' | 'throw' | 'slide' | 'out' | 'celebrate' | 'cover'
  | 'stance' | 'swing' | 'bunt' | 'windup' | 'crouch' | 'umpire' | 'sit' | 'cheer' | 'walk' | 'strikeCall';

const SKIN = ['#f1c7a1', '#dca97f', '#b97f55', '#7a4f33'];
const HAIR = ['#1b1b1b', '#3b2618', '#6b4423', '#a07040', '#c9c9c9'];

export interface UniformStyle {
  primary: string;
  secondary: string;
  accent: string;
  pants?: string;
}

// geometry cache shared by all players
const G = {
  limb: new THREE.CapsuleGeometry(0.065, 0.32, 3, 8),
  thigh: new THREE.CapsuleGeometry(0.085, 0.34, 3, 8),
  shin: new THREE.CapsuleGeometry(0.07, 0.34, 3, 8),
  torso: new THREE.CapsuleGeometry(0.17, 0.34, 4, 10),
  hips: new THREE.CapsuleGeometry(0.16, 0.08, 3, 10),
  head: new THREE.SphereGeometry(0.115, 14, 12),
  cap: new THREE.SphereGeometry(0.122, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2),
  brim: new THREE.CylinderGeometry(0.11, 0.11, 0.015, 12, 1, false, 0, Math.PI),
  helmet: new THREE.SphereGeometry(0.135, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
  hand: new THREE.SphereGeometry(0.05, 8, 6),
  glove: new THREE.SphereGeometry(0.085, 10, 8),
  shoe: new THREE.BoxGeometry(0.1, 0.07, 0.26),
  bat: new THREE.CylinderGeometry(0.033, 0.014, 0.86, 10),
  plane: new THREE.PlaneGeometry(0.3, 0.3),
  mask: new THREE.BoxGeometry(0.2, 0.2, 0.06),
  chestPad: new THREE.BoxGeometry(0.36, 0.42, 0.08),
  shinGuard: new THREE.BoxGeometry(0.12, 0.36, 0.1),
  shadow: new THREE.CircleGeometry(0.42, 16),
  // equipment details
  helmetBrim: new THREE.CylinderGeometry(0.14, 0.14, 0.012, 14, 1, false, -Math.PI / 2, Math.PI),
  earFlap: new THREE.SphereGeometry(0.07, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2),
  gloveThumb: new THREE.CapsuleGeometry(0.022, 0.07, 3, 6),
  gloveWeb: new THREE.BoxGeometry(0.07, 0.06, 0.012),
  mitt: new THREE.SphereGeometry(0.105, 12, 10),
  maskBar: new THREE.BoxGeometry(0.19, 0.012, 0.012),
  maskPad: new THREE.BoxGeometry(0.2, 0.05, 0.05),
  batKnob: new THREE.CylinderGeometry(0.022, 0.022, 0.018, 10),
  batGrip: new THREE.CylinderGeometry(0.0165, 0.0155, 0.24, 8),
};

const matCache = new Map<string, THREE.Material>();
function mat(color: string, rough = 0.75, metal = 0): THREE.MeshStandardMaterial {
  const key = `${color}|${rough}|${metal}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    matCache.set(key, m);
  }
  return m;
}
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false });

interface Joint { obj: THREE.Object3D; target: THREE.Euler }

export class PlayerModel {
  private details: THREE.Object3D[] = [];
  readonly role: 'fielder' | 'batter' | 'catcher' | 'umpire' | 'runner' | 'pitcher' | undefined;
  private lodFar = false;
  root = new THREE.Group();
  body = new THREE.Group(); // allows whole-body tilt (dive / slide)
  hips = new THREE.Group();
  torso = new THREE.Group();
  head = new THREE.Group();
  shL = new THREE.Group(); elL = new THREE.Group();
  shR = new THREE.Group(); elR = new THREE.Group();
  hipL = new THREE.Group(); knL = new THREE.Group();
  hipR = new THREE.Group(); knR = new THREE.Group();
  bat: THREE.Mesh | null = null;
  glove: THREE.Mesh | null = null;
  helmet: THREE.Object3D | null = null;
  cap: THREE.Group | null = null;
  gear: THREE.Object3D[] = [];
  anim: Anim = 'idle';
  animT = 0;
  phase = Math.random() * 10;
  param = 0; // anim-specific progress (0..1) for swing / windup / throw
  lefty = false; // throws / bats left
  heading = 0;
  targetHeading = 0;
  bodyY = 0;
  private joints: Joint[] = [];
  private numberTex: THREE.Texture | null = null;
  shadow: THREE.Mesh;
  scale: number;

  constructor(style: UniformStyle, opts: { number?: number; name?: string; appearance?: Appearance; lefty?: boolean; role?: 'fielder' | 'batter' | 'catcher' | 'umpire' | 'runner' | 'pitcher' }) {
    const ap = opts.appearance ?? { skin: 0, hair: 0, height: 180, build: 1, beard: false };
    this.scale = ap.height / 180;
    this.lefty = !!opts.lefty;
    this.role = opts.role;
    const umpire = opts.role === 'umpire';
    const shirt = mat(umpire ? '#1c1c22' : style.primary, 0.8);
    const sleeve = mat(umpire ? '#1c1c22' : style.secondary, 0.8);
    const pants = mat(umpire ? '#4a4a52' : style.pants ?? (isDark(style.primary) ? style.primary : '#ececec'), 0.85);
    const socks = mat(umpire ? '#111' : style.secondary, 0.8);
    const skin = mat(SKIN[ap.skin % 4], 0.6);
    const hair = mat(HAIR[ap.hair % 5], 0.9);
    const capM = mat(umpire ? '#111' : style.secondary, 0.6);
    const shoe = mat(umpire ? '#000' : '#111', 0.5);
    const w = ap.build;

    this.root.add(this.body);
    this.body.add(this.hips);
    this.hips.position.y = 0.95;
    const hipsMesh = new THREE.Mesh(G.hips, pants);
    hipsMesh.rotation.z = Math.PI / 2;
    hipsMesh.scale.set(1, w, w);
    this.hips.add(hipsMesh);
    // torso
    this.hips.add(this.torso);
    this.torso.position.y = 0.08;
    const chest = new THREE.Mesh(G.torso, shirt);
    chest.position.y = 0.26;
    chest.scale.set(w * 1.08, 1, w * 0.78);
    this.torso.add(chest);
    // number on back
    if (opts.number !== undefined && !umpire) {
      this.numberTex = numberTexture(opts.number, opts.name ?? '', style.accent);
      const num = new THREE.Mesh(G.plane, new THREE.MeshBasicMaterial({ map: this.numberTex, transparent: true }));
      num.position.set(0, 0.3, 0.145 * w);
      num.scale.setScalar(0.95);
      this.torso.add(num);
      const front = new THREE.Mesh(G.plane, new THREE.MeshBasicMaterial({ map: this.numberTex, transparent: true }));
      front.position.set(0.07, 0.36, -0.14 * w);
      front.rotation.y = Math.PI;
      front.scale.setScalar(0.4);
      this.torso.add(front);
      this.details.push(num, front);
    }
    // head
    this.torso.add(this.head);
    this.head.position.y = 0.58;
    const headM = new THREE.Mesh(G.head, skin);
    headM.position.y = 0.06;
    this.head.add(headM);
    const hairM = new THREE.Mesh(G.cap, hair);
    hairM.position.y = 0.075;
    hairM.scale.set(0.98, 0.9, 0.98);
    this.head.add(hairM);
    if (ap.beard) {
      const beard = new THREE.Mesh(G.cap, hair);
      beard.rotation.x = Math.PI;
      beard.position.set(0, 0.05, -0.012);
      beard.scale.set(0.9, 0.5, 0.9);
      this.head.add(beard);
      this.details.push(beard);
    }
    // cap
    this.cap = new THREE.Group();
    const capTop = new THREE.Mesh(G.cap, capM);
    capTop.position.y = 0.09;
    this.cap.add(capTop);
    const brim = new THREE.Mesh(G.brim, capM);
    brim.position.set(0, 0.1, -0.08);
    brim.rotation.y = Math.PI / 2;
    this.cap.add(brim);
    this.details.push(brim);
    this.head.add(this.cap);
    // arms
    const mkArm = (sh: THREE.Group, el: THREE.Group, side: number) => {
      sh.position.set(side * 0.21 * w, 0.46, 0);
      this.torso.add(sh);
      const up = new THREE.Mesh(G.limb, sleeve);
      up.position.y = -0.17;
      sh.add(up);
      el.position.y = -0.36;
      sh.add(el);
      const fore = new THREE.Mesh(G.limb, skin);
      fore.position.y = -0.17;
      fore.scale.set(0.9, 0.95, 0.9);
      el.add(fore);
      const hand = new THREE.Mesh(G.hand, skin);
      hand.position.y = -0.36;
      el.add(hand);
      this.details.push(hand);
      return hand;
    };
    mkArm(this.shL, this.elL, -1);
    mkArm(this.shR, this.elR, 1);
    // legs
    const mkLeg = (hp: THREE.Group, kn: THREE.Group, side: number) => {
      hp.position.set(side * 0.1 * w, 0, 0);
      this.hips.add(hp);
      const th = new THREE.Mesh(G.thigh, pants);
      th.position.y = -0.22;
      hp.add(th);
      kn.position.y = -0.46;
      hp.add(kn);
      const sh = new THREE.Mesh(G.shin, socks);
      sh.position.y = -0.2;
      kn.add(sh);
      const sho = new THREE.Mesh(G.shoe, shoe);
      sho.position.set(0, -0.44, -0.05);
      kn.add(sho);
      this.details.push(sho);
    };
    mkLeg(this.hipL, this.knL, -1);
    mkLeg(this.hipR, this.knR, 1);
    this.root.scale.setScalar(this.scale);
    this.shadow = new THREE.Mesh(G.shadow, shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.02;
    this.shadow.renderOrder = 1;
    for (const o of [this.body, this.hips, this.torso, this.head, this.shL, this.elL, this.shR, this.elR, this.hipL, this.knL, this.hipR, this.knR]) {
      this.joints.push({ obj: o, target: new THREE.Euler() });
    }
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
    if (opts.role === 'catcher') this.addCatcherGear(style);
  }

  private gloveHand(): THREE.Group { return this.lefty ? this.elR : this.elL; }
  private throwHand(): THREE.Group { return this.lefty ? this.elL : this.elR; }

  /** Distance LOD: far players drop small parts and stop casting shadows. */
  setLod(far: boolean) {
    if (far === this.lodFar) return;
    this.lodFar = far;
    for (const d of this.details) d.visible = !far;
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = !far; });
  }

  giveGlove(color = '#7a4a22') {
    if (this.glove) return;
    // catchers wear a round mitt; everybody else a glove with thumb and webbing
    const catcher = this.role === 'catcher';
    this.glove = new THREE.Mesh(catcher ? G.mitt : G.glove, mat(color, 0.7));
    this.glove.scale.set(1, catcher ? 1.05 : 1.2, 0.7);
    this.glove.position.set(0, -0.4, -0.02);
    this.glove.castShadow = true;
    const dark = mat('#3b2412', 0.8);
    const thumb = new THREE.Mesh(G.gloveThumb, mat(color, 0.7));
    thumb.position.set(this.lefty ? -0.07 : 0.07, -0.02, -0.02);
    thumb.rotation.z = this.lefty ? 0.5 : -0.5;
    this.glove.add(thumb);
    if (!catcher) {
      const web = new THREE.Mesh(G.gloveWeb, dark);
      web.position.set(this.lefty ? -0.035 : 0.035, 0.06, -0.03);
      this.glove.add(web);
    }
    this.gloveHand().add(this.glove);
  }
  removeGlove() {
    if (this.glove) { this.glove.parent?.remove(this.glove); this.glove = null; }
  }
  giveBat() {
    if (this.bat) return;
    this.bat = new THREE.Mesh(G.bat, mat('#c89b5c', 0.5));
    this.bat.castShadow = true;
    // knob and grip tape at the handle end (the thin end is at -y)
    const knob = new THREE.Mesh(G.batKnob, mat('#5a3a1e', 0.6));
    knob.position.y = -0.43;
    this.bat.add(knob);
    const grip = new THREE.Mesh(G.batGrip, mat('#1c1c1c', 0.9));
    grip.position.y = -0.3;
    this.bat.add(grip);
    // held in the top hand; points up
    this.bat.position.set(0, -0.36, 0);
    this.bat.geometry.translate(0, 0, 0);
    const holder = new THREE.Group();
    holder.add(this.bat);
    this.bat.position.y = 0.43 - 0.06;
    this.bat.userData.holder = holder;
    holder.position.y = -0.38;
    (this.lefty ? this.elL : this.elR).add(holder);
  }
  removeBat() {
    if (this.bat) { (this.bat.userData.holder as THREE.Object3D).parent?.remove(this.bat.userData.holder); this.bat = null; }
  }
  setHelmet(on: boolean, color: string) {
    // the ear flap must face the pitcher: rebuild when a switch-hitter changes sides
    if (on && this.helmet && this.helmet.userData.lefty !== this.lefty) this.setHelmet(false, color);
    if (on && !this.helmet) {
      const shell = mat(color, 0.25, 0.2);
      const h = new THREE.Group();
      const dome = new THREE.Mesh(G.helmet, shell);
      dome.position.y = 0.075;
      h.add(dome);
      const brim = new THREE.Mesh(G.helmetBrim, shell);
      brim.position.set(0, 0.035, -0.02);
      brim.scale.set(0.9, 1, 1.25);
      h.add(brim);
      if (this.role !== 'catcher') {
        // ear flap on the side that faces the pitcher (left ear for a right-handed batter)
        const flap = new THREE.Mesh(G.earFlap, shell);
        flap.rotation.z = this.lefty ? -Math.PI / 2 : Math.PI / 2;
        flap.position.set(this.lefty ? 0.105 : -0.105, 0.0, 0.0);
        flap.scale.set(1, 0.6, 1.1);
        h.add(flap);
      }
      h.userData.lefty = this.lefty;
      this.helmet = h;
      this.head.add(this.helmet);
      if (this.cap) this.cap.visible = false;
    } else if (!on && this.helmet) {
      this.head.remove(this.helmet);
      this.helmet = null;
      if (this.cap) this.cap.visible = true;
    }
  }
  private addCatcherGear(style: UniformStyle) {
    const gear = mat('#222', 0.5);
    // mask: padded frame with a cage of bars in front of the face
    const mask = new THREE.Group();
    mask.position.set(0, 0.02, -0.12);
    for (const y of [0.09, -0.09]) {
      const padM = new THREE.Mesh(G.maskPad, mat('#3a2a1e', 0.9));
      padM.position.set(0, y, 0.02);
      mask.add(padM);
    }
    for (let i = 0; i < 5; i++) {
      const bar = new THREE.Mesh(G.maskBar, gear);
      bar.position.set(0, -0.07 + i * 0.035, -0.015);
      mask.add(bar);
    }
    const vbar = new THREE.Mesh(G.maskBar, gear);
    vbar.rotation.z = Math.PI / 2;
    vbar.position.z = -0.016;
    mask.add(vbar);
    this.head.add(mask);
    const pad = new THREE.Mesh(G.chestPad, mat(style.secondary, 0.6));
    pad.position.set(0, 0.28, -0.13);
    this.torso.add(pad);
    for (const kn of [this.knL, this.knR]) {
      const g = new THREE.Mesh(G.shinGuard, mat(style.secondary, 0.5));
      g.position.set(0, -0.18, -0.05);
      kn.add(g);
    }
    this.setHelmet(true, '#222');
  }

  setAnim(a: Anim, param = 0) {
    if (a !== this.anim) {
      this.anim = a;
      this.animT = 0;
    }
    this.param = param;
  }

  setPos(x: number, z: number) {
    this.root.position.x = x;
    this.root.position.z = z;
    this.shadow.position.x = x;
    this.shadow.position.z = z;
  }
  face(x: number, z: number) {
    const dx = x - this.root.position.x;
    const dz = z - this.root.position.z;
    if (dx * dx + dz * dz < 1e-4) return;
    // model forward is -z
    this.targetHeading = Math.atan2(-dx, -dz);
  }
  faceAngle(a: number) { this.targetHeading = a; }

  /** Compute target pose for the current animation and blend joints toward it. */
  update(dt: number, instant = false) {
    this.animT += dt;
    this.phase += dt;
    const T = this.joints;
    for (const j of T) j.target.set(0, 0, 0);
    const [, hips, torso, head, shL, elL, shR, elR, hipL, knL, hipR, knR] = T.map((j) => j.target);
    let y = 0;
    let bodyTilt = 0;
    let bodyRoll = 0;
    const L = this.lefty ? -1 : 1; // mirror for lefties
    const t = this.phase;
    const p = this.param;
    // arm helpers: rotation.x negative raises arm forward
    switch (this.anim) {
      case 'idle':
      case 'walk': {
        shL.z = -0.08; shR.z = 0.08;
        elL.x = -0.15; elR.x = -0.15;
        const b = Math.sin(t * 1.6) * 0.02;
        torso.x = b;
        if (this.anim === 'walk') {
          const s = Math.sin(t * 7);
          hipL.x = s * 0.45; hipR.x = -s * 0.45; knL.x = Math.max(0, -s) * 0.6; knR.x = Math.max(0, s) * 0.6;
          shL.x = -s * 0.3; shR.x = s * 0.3;
        }
        break;
      }
      case 'ready':
      case 'cover': {
        y = -0.12;
        hips.x = 0.35; torso.x = 0.25; head.x = -0.4;
        hipL.x = -0.75; hipR.x = -0.75; knL.x = 1.0; knR.x = 1.0;
        hipL.z = -0.18; hipR.z = 0.18;
        shL.x = -0.6; shR.x = -0.6; elL.x = -0.6; elR.x = -0.6;
        shL.z = -0.2; shR.z = 0.2;
        y += Math.sin(t * 3) * 0.008;
        break;
      }
      case 'run':
      case 'jog': {
        const sp = this.anim === 'run' ? 12 : 8;
        const amp = this.anim === 'run' ? 1 : 0.65;
        const s = Math.sin(t * sp);
        const c = Math.cos(t * sp);
        torso.x = 0.22 * amp; hips.x = 0.1 * amp;
        hipL.x = -s * 0.9 * amp; hipR.x = s * 0.9 * amp;
        knL.x = (0.4 + Math.max(0, c) * 1.2) * amp; knR.x = (0.4 + Math.max(0, -c) * 1.2) * amp;
        shL.x = s * 0.9 * amp; shR.x = -s * 0.9 * amp;
        elL.x = -1.2 * amp; elR.x = -1.2 * amp;
        y = Math.abs(c) * 0.05 * amp;
        break;
      }
      case 'field': {
        y = -0.35;
        hips.x = 0.6; torso.x = 0.6; head.x = -0.5;
        hipL.x = -1.3; hipR.x = -0.9; knL.x = 1.6; knR.x = 1.4;
        hipL.z = -0.3; hipR.z = 0.3;
        shL.x = -1.2; shR.x = -1.1; elL.x = -0.2; elR.x = -0.2;
        break;
      }
      case 'catch': {
        shL.x = -2.4 * (this.lefty ? 0.3 : 1); shR.x = -2.4 * (this.lefty ? 1 : 0.3);
        elL.x = -0.3; elR.x = -0.3;
        torso.x = -0.1;
        break;
      }
      case 'jump': {
        const k = Math.min(1, this.animT / 0.35);
        y = Math.sin(Math.min(Math.PI, this.animT * 5)) * 0.6;
        shL.x = -2.9; shR.x = -2.9 * 0.5; elL.x = -0.1;
        hipL.x = -0.5 * k; knL.x = 1.2 * k; knR.x = 0.6 * k;
        break;
      }
      case 'dive': {
        const k = Math.min(1, this.animT / 0.3);
        bodyTilt = 1.45 * k;
        bodyRoll = 0.3 * L * k;
        y = -0.55 * k + Math.sin(Math.min(Math.PI, this.animT * 6)) * 0.25;
        shL.x = -2.9; shR.x = -2.6; hipL.x = 0.3; hipR.x = 0.4; knL.x = 0.5; knR.x = 0.3;
        break;
      }
      case 'throw': {
        // param drives windup 0->1
        const k = Math.min(1, this.animT / 0.45);
        const arm = this.lefty ? shL : shR;
        const el = this.lefty ? elL : elR;
        const off = this.lefty ? shR : shL;
        if (k < 0.55) {
          arm.x = 0.9 * (k / 0.55) + 0.3; arm.z = 1.2 * L; el.x = -1.4;
          off.x = -1.3; torso.y = 0.6 * L;
        } else {
          const u = (k - 0.55) / 0.45;
          arm.x = 0.9 - u * 3.6; arm.z = 1.2 * L * (1 - u); el.x = -1.4 * (1 - u);
          off.x = -0.3; torso.y = 0.6 * L * (1 - u * 1.6); torso.x = u * 0.5;
          hipL.x = -0.4 * u; knR.x = 0.6 * u;
        }
        break;
      }
      case 'slide': {
        const k = Math.min(1, this.animT / 0.25);
        bodyTilt = -1.15 * k;
        y = -0.6 * k;
        hipL.x = -1.3 * k; hipR.x = -0.8 * k; knR.x = 1.4 * k;
        shL.x = -2.6; shR.x = -2.6;
        break;
      }
      case 'out': {
        torso.x = 0.35; head.x = 0.4;
        shL.z = -0.1; shR.z = 0.1;
        break;
      }
      case 'celebrate':
      case 'cheer': {
        const s = Math.sin(t * 9);
        shL.x = -2.8 + s * 0.2; shR.x = -2.8 - s * 0.2; shL.z = -0.3; shR.z = 0.3;
        y = Math.max(0, Math.sin(t * 6)) * 0.18;
        knL.x = 0.2; knR.x = 0.2;
        break;
      }
      case 'stance': {
        // batting stance; batter faces the plate (sideways)
        y = -0.06;
        hipL.x = -0.25; hipR.x = -0.1; knL.x = 0.35; knR.x = 0.3;
        hipL.z = -0.22; hipR.z = 0.22;
        torso.x = 0.25; torso.y = 0.25 * L;
        head.y = -1.1 * L; head.x = -0.15;
        // hands up near back shoulder
        shR.x = -1.3; shR.z = 0.7 * L; elR.x = -1.9;
        shL.x = -1.3; shL.z = 0.7 * L; elL.x = -1.9;
        if (this.lefty) { shR.z = -0.7; shL.z = -0.7; }
        torso.z = Math.sin(t * 2) * 0.02;
        break;
      }
      case 'swing': {
        // param: 0 start .. 1 finish ; contact around 0.55
        const u = Math.min(1, p);
        const rot = -1.2 + u * 3.6; // torso rotation through the zone
        torso.y = (0.3 - u * 2.2) * L;
        hips.y = (0.2 - u * 1.3) * L;
        head.y = (-1.1 + u * 0.4) * L;
        torso.x = 0.25;
        const armSweep = Math.max(-1.6, Math.min(1.2, rot));
        shR.x = -1.4 + Math.sin(u * Math.PI) * 0.3; shL.x = -1.4 + Math.sin(u * Math.PI) * 0.3;
        shR.z = (0.7 - u * 1.4) * L; shL.z = (0.7 - u * 1.4) * L;
        elR.x = -1.9 + u * 1.7; elL.x = -1.9 + u * 1.7;
        void armSweep;
        hipL.x = -0.25 - u * 0.2; knR.x = 0.3 + u * 0.5; hipR.y = u * 0.6 * L;
        y = -0.06;
        break;
      }
      case 'bunt': {
        y = -0.15;
        torso.x = 0.35; torso.y = -0.4 * L;
        hipL.x = -0.5; hipR.x = -0.5; knL.x = 0.8; knR.x = 0.8;
        shR.x = -1.5; shL.x = -1.5; elR.x = -0.3; elL.x = -0.3;
        shR.z = 0.2 * L; shL.z = -0.2 * L;
        head.y = -0.6 * L;
        break;
      }
      case 'windup': {
        // param 0..1 : set -> leg kick -> stride -> release(0.8) -> follow
        const u = p;
        const arm = this.lefty ? shL : shR;
        const el = this.lefty ? elL : elR;
        const off = this.lefty ? shR : shL;
        const lift = this.lefty ? hipR : hipL;
        const liftK = this.lefty ? knR : knL;
        const plant = this.lefty ? hipL : hipR;
        if (u < 0.35) {
          const k = u / 0.35;
          lift.x = -1.5 * k; liftK.x = 1.5 * k;
          torso.y = 0.9 * L * k; torso.x = -0.05;
          arm.x = -0.5; off.x = -0.5; el.x = -1.5; (this.lefty ? elR : elL).x = -1.5;
          y = 0.02 * k;
        } else if (u < 0.75) {
          const k = (u - 0.35) / 0.4;
          lift.x = -1.5 + k * 1.0; liftK.x = 1.5 - k * 1.2;
          plant.x = 0.2 * k;
          torso.y = 0.9 * L * (1 - k * 0.5);
          arm.x = -0.5 + k * 1.6; arm.z = 1.4 * L * k; el.x = -1.5 - k * 0.3;
          off.x = -1.4 * k; off.z = -0.3 * L;
          y = -0.1 * k;
        } else {
          const k = Math.min(1, (u - 0.75) / 0.25);
          lift.x = -0.5 - k * 0.3; liftK.x = 0.3 + k * 0.2;
          plant.x = 0.2 + k * 0.6; (this.lefty ? knL : knR).x = 0.8 * k;
          torso.y = 0.45 * L * (1 - k * 2.2); torso.x = k * 0.75;
          arm.x = 1.1 - k * 3.7; arm.z = 1.4 * L * (1 - k); el.x = -1.8 * (1 - k);
          off.x = -1.4 + k * 1.6;
          y = -0.1 - k * 0.08;
        }
        break;
      }
      case 'crouch': {
        y = -0.5;
        hipL.x = -1.6; hipR.x = -1.6; knL.x = 2.2; knR.x = 2.2;
        hipL.z = -0.4; hipR.z = 0.4;
        torso.x = 0.2;
        (this.lefty ? shR : shL).x = -1.4; (this.lefty ? elR : elL).x = -0.2;
        (this.lefty ? shL : shR).x = -0.2;
        break;
      }
      case 'umpire': {
        y = -0.3;
        hipL.x = -1.0; hipR.x = -1.0; knL.x = 1.3; knR.x = 1.3;
        hipL.z = -0.35; hipR.z = 0.35;
        torso.x = 0.45; head.x = -0.45;
        shL.x = -0.4; shR.x = -0.4; elL.x = -1.2; elR.x = -1.2;
        break;
      }
      case 'strikeCall': {
        shR.x = -1.2; shR.z = 1.6; elR.x = -1.8;
        torso.y = -0.3;
        break;
      }
      case 'sit': {
        y = -0.45;
        hipL.x = -1.5; hipR.x = -1.5; knL.x = 1.5; knR.x = 1.5;
        break;
      }
    }
    // blend
    const k = instant ? 1 : 1 - Math.exp(-dt * 16);
    for (const j of T) {
      j.obj.rotation.x += (j.target.x - j.obj.rotation.x) * k;
      j.obj.rotation.y += (j.target.y - j.obj.rotation.y) * k;
      j.obj.rotation.z += (j.target.z - j.obj.rotation.z) * k;
    }
    this.body.rotation.x += (bodyTilt - this.body.rotation.x) * k;
    this.body.rotation.z += (bodyRoll - this.body.rotation.z) * k;
    this.bodyY += (y - this.bodyY) * (instant ? 1 : 1 - Math.exp(-dt * 14));
    this.body.position.y = this.bodyY;
    // heading
    let dh = this.targetHeading - this.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    this.heading += dh * (instant ? 1 : 1 - Math.exp(-dt * 10));
    this.root.rotation.y = this.heading;
    this.shadow.scale.setScalar(1 - Math.min(0.5, Math.max(0, this.bodyY)));
  }

  /** world position of the throwing hand (approx) */
  handWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.throwHand().localToWorld(out.set(0, -0.36, 0));
  }
  gloveWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.gloveHand().localToWorld(out.set(0, -0.4, 0));
  }

  addTo(scene: THREE.Object3D) {
    scene.add(this.root);
    scene.add(this.shadow);
  }
  dispose() {
    this.root.parent?.remove(this.root);
    this.shadow.parent?.remove(this.shadow);
    this.numberTex?.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.material && (m.material as THREE.MeshBasicMaterial).map === this.numberTex) (m.material as THREE.Material).dispose();
    });
  }
}

function isDark(hex: string): boolean {
  const c = new THREE.Color(hex);
  return c.r * 0.3 + c.g * 0.59 + c.b * 0.11 < 0.35;
}
