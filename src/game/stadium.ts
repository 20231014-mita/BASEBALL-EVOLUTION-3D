// Procedural ballpark: field, stands with animated crowd, fence, lights, scoreboard, screen.
import * as THREE from 'three';
import { BASES, type StadiumSpec, fenceDistance } from '../core/field';
import type { TimeOfDay } from '../core/types';
import type { Weather } from '../core/weather';
import { adBoardTexture, distanceMarker, fieldTexture, grassDetailTexture, makeCanvasTexture, FIELD_CENTER_Z, FIELD_TEX_SIZE } from './textures';

export interface QualityProfile {
  name: string;
  pixelRatio: number;
  shadows: boolean;
  shadowMapSize: number;
  crowd: number;
  fieldTex: number;
  antialias: boolean;
  bigScreen: boolean;
}

export const QUALITY: Record<'low' | 'medium' | 'high' | 'ultra', QualityProfile> = {
  low: { name: '低', pixelRatio: 0.75, shadows: false, shadowMapSize: 512, crowd: 1500, fieldTex: 1024, antialias: false, bigScreen: false },
  medium: { name: '中', pixelRatio: 1, shadows: true, shadowMapSize: 1024, crowd: 4000, fieldTex: 2048, antialias: false, bigScreen: false },
  high: { name: '高', pixelRatio: 1.5, shadows: true, shadowMapSize: 2048, crowd: 8000, fieldTex: 2048, antialias: true, bigScreen: true },
  ultra: { name: '最高', pixelRatio: 2, shadows: true, shadowMapSize: 4096, crowd: 14000, fieldTex: 4096, antialias: true, bigScreen: true },
};

/** Boundary of the playing field (fair fence + foul-territory walls), as points around home. */
export function boundary(st: StadiumSpec): { x: number; z: number; nx: number; nz: number; fair: boolean }[] {
  const pts: { x: number; z: number; fair: boolean }[] = [];
  // behind home plate: arc radius 19 from the 3B-side foul wall to the 1B side
  const foulOff = 17;
  // 3B side foul wall: line parallel to the 3B line, offset outward
  const lineDir3 = { x: -Math.SQRT1_2, z: -Math.SQRT1_2 };
  const out3 = { x: -Math.SQRT1_2, z: Math.SQRT1_2 }; // outward (foul side) normal of 3B line
  const lineDir1 = { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
  const out1 = { x: Math.SQRT1_2, z: Math.SQRT1_2 };
  // start: behind home arc
  for (let a = 200; a >= 160; a -= 4) {
    const r = (a * Math.PI) / 180;
    pts.push({ x: Math.sin(r) * 19, z: -Math.cos(r) * 19, fair: false });
  }
  // 1B foul wall from near home to RF corner
  for (let d = 10; d <= st.rf - 8; d += 6) pts.push({ x: lineDir1.x * d + out1.x * foulOff * Math.min(1, d / 22), z: lineDir1.z * d + out1.z * foulOff * Math.min(1, d / 22), fair: false });
  // fair fence RF -> LF
  for (let a = 45; a >= -45; a -= 1.5) {
    const phi = (a * Math.PI) / 180;
    const d = fenceDistance(st, phi);
    pts.push({ x: Math.sin(phi) * d, z: -Math.cos(phi) * d, fair: true });
  }
  for (let d = st.lf - 8; d >= 10; d -= 6) pts.push({ x: lineDir3.x * d + out3.x * foulOff * Math.min(1, d / 22), z: lineDir3.z * d + out3.z * foulOff * Math.min(1, d / 22), fair: false });
  pts.push({ ...pts[0] });
  // outward normals
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    // boundary runs clockwise when viewed from above (+y)... choose normal pointing away from field center
    let nx = tz / len;
    let nz = -tx / len;
    const cx = 0;
    const cz = -50;
    if ((p.x - cx) * nx + (p.z - cz) * nz < 0) { nx = -nx; nz = -nz; }
    return { ...p, nx, nz };
  });
}

export interface Stadium {
  group: THREE.Group;
  update(time: number, dt: number): void;
  setExcite(v: number): void;
  /** apply a new quality profile without rebuilding (crowd density, big screen, shadow resolution) */
  applyQuality(q: QualityProfile): void;
  crowdCount(): number;
  /** false for parks without a video screen */
  hasScreen: boolean;
  scoreboard: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture };
  screen: { mesh: THREE.Mesh; target: THREE.WebGLRenderTarget; textTex: ReturnType<typeof makeCanvasTexture> };
  sun: THREE.DirectionalLight;
  dispose(): void;
}

type SkySpec = { top: string; bottom: string; sun: string; sunI: number; hemi: number; fog: string; exposure: number };
const SKY: Record<TimeOfDay, SkySpec> = {
  morning: { top: '#4f86d6', bottom: '#ffe0bd', sun: '#ffe6c4', sunI: 2.0, hemi: 0.9, fog: '#e8dccb', exposure: 1.0 },
  day: { top: '#2f6fd1', bottom: '#cfe6ff', sun: '#fff5e0', sunI: 2.6, hemi: 1.0, fog: '#cfe2f7', exposure: 1.0 },
  evening: { top: '#2a2f6b', bottom: '#ff9a5a', sun: '#ffb070', sunI: 1.6, hemi: 0.7, fog: '#c98a6a', exposure: 1.05 },
  night: { top: '#03050d', bottom: '#14203a', sun: '#dfe8ff', sunI: 1.9, hemi: 0.55, fog: '#0b1224', exposure: 1.1 },
};

/** Sky / light settings for a time of day, dimmed and greyed for cloud or rain. */
export function skyFor(time: TimeOfDay, weather: Weather, dome = false): SkySpec {
  if (dome) return { top: '#2a3550', bottom: '#5a6478', sun: '#fffaf0', sunI: 2.2, hemi: 1.15, fog: '#3a4256', exposure: 1.0 };
  const b = SKY[time] ?? SKY.day;
  if (weather === 'clear') return b;
  const grey = (c: string, k: number) => '#' + new THREE.Color(c).lerp(new THREE.Color(time === 'night' ? '#151a22' : '#8d939b'), k).getHexString();
  const k = weather === 'rain' ? 0.8 : 0.6;
  return { ...b, top: grey(b.top, k), bottom: grey(b.bottom, k), fog: grey(b.fog, k), sunI: b.sunI * (weather === 'rain' ? 0.35 : 0.5), hemi: b.hemi * 1.1 };
}

export function buildStadium(st: StadiumSpec, time: TimeOfDay, q: QualityProfile, crowdColors: string[], weather: Weather = 'clear'): Stadium {
  const g = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => { disposables.push(x); return x; };
  const kind = st.kind ?? (st.dome ? 'dome' : 'pro');
  const dome = !!st.dome;
  if (dome) weather = 'clear';
  const sky = skyFor(time, weather, dome);
  const lit = time === 'night' || dome; // stadium lights on

  // ---- sky dome ----
  const skyMat = track(new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Color(sky.top) }, bottom: { value: new THREE.Color(sky.bottom) }, night: { value: time === 'night' && weather === 'clear' && !dome ? 1 : 0 } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);} ',
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform float night; varying vec3 vP;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164)))*43758.5453); }
      void main(){ float t = clamp(vP.y*1.6+0.1,0.0,1.0); vec3 c = mix(bottom, top, pow(t,0.7));
        if(night>0.5){ vec3 q = floor(vP*400.0); float s = step(0.9975, h(q)); c += s*vec3(0.9)*t; }
        gl_FragColor = vec4(c,1.0);} `,
  }));
  const skyMesh = new THREE.Mesh(track(new THREE.SphereGeometry(900, 32, 16)), skyMat);
  skyMesh.renderOrder = -1;
  g.add(skyMesh);

  // ---- ground ----
  const ftex = track(fieldTexture(st, q.fieldTex));
  const detail = track(grassDetailTexture());
  detail.repeat.set(120, 120);
  const fieldMat = track(new THREE.MeshStandardMaterial({ map: ftex, roughness: 0.95, metalness: 0, bumpMap: detail, bumpScale: 0.6 }));
  const field = new THREE.Mesh(track(new THREE.PlaneGeometry(FIELD_TEX_SIZE, FIELD_TEX_SIZE)), fieldMat);
  field.rotation.x = -Math.PI / 2;
  field.position.set(0, 0, FIELD_CENTER_Z);
  field.receiveShadow = true;
  g.add(field);
  const outer = new THREE.Mesh(track(new THREE.PlaneGeometry(1600, 1600)), track(new THREE.MeshStandardMaterial({ color: '#3d4a3a', roughness: 1 })));
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.05;
  g.add(outer);

  // ---- bases, plate, mound, rubber ----
  const white = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 }));
  for (const b of BASES.slice(1)) {
    const base = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 0.08, 0.38)), white);
    base.position.set(b.x, 0.04, b.z);
    base.rotation.y = Math.PI / 4;
    base.castShadow = true;
    g.add(base);
  }
  const plateShape = new THREE.Shape();
  plateShape.moveTo(-0.216, 0); plateShape.lineTo(0.216, 0); plateShape.lineTo(0.216, 0.216); plateShape.lineTo(0, 0.43); plateShape.lineTo(-0.216, 0.216); plateShape.closePath();
  const plate = new THREE.Mesh(track(new THREE.ShapeGeometry(plateShape)), white);
  plate.rotation.x = -Math.PI / 2;
  plate.position.set(0, 0.012, -0.43 + 0.43);
  plate.rotation.z = Math.PI;
  g.add(plate);
  const mound = new THREE.Mesh(track(new THREE.CylinderGeometry(2.0, 2.75, 0.25, 32)), track(new THREE.MeshStandardMaterial({ color: '#b88a5a', roughness: 1 })));
  mound.position.set(0, 0.125, -18.44);
  mound.receiveShadow = true;
  g.add(mound);
  const rubber = new THREE.Mesh(track(new THREE.BoxGeometry(0.61, 0.03, 0.15)), white);
  rubber.position.set(0, 0.26, -18.44);
  g.add(rubber);

  // ---- outfield wall ----
  const bnd = boundary(st);
  const wallH = st.fenceHeight;
  const wallPos: number[] = [];
  const wallUv: number[] = [];
  let acc = 0;
  for (let i = 0; i < bnd.length; i++) {
    const p = bnd[i];
    const h = p.fair ? wallH : 1.2;
    if (i > 0) acc += Math.hypot(p.x - bnd[i - 1].x, p.z - bnd[i - 1].z);
    wallPos.push(p.x, 0, p.z, p.x, h, p.z);
    wallUv.push(acc / 12, 0, acc / 12, 1);
  }
  const wallIdx: number[] = [];
  for (let i = 0; i < bnd.length - 1; i++) {
    const a = i * 2;
    wallIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const wallGeo = track(new THREE.BufferGeometry());
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
  wallGeo.setIndex(wallIdx);
  wallGeo.computeVertexNormals();
  const adTex = track(adBoardTexture());
  const wallMat = kind === 'practice'
    ? track(new THREE.MeshStandardMaterial({ color: '#2f5a3c', roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }))
    : track(new THREE.MeshStandardMaterial({ map: adTex, roughness: 0.8, side: THREE.DoubleSide }));
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.receiveShadow = true;
  g.add(wall);
  // yellow top line on fair fence
  const topPts = bnd.filter((p) => p.fair).map((p) => new THREE.Vector3(p.x, wallH + 0.02, p.z));
  const topLine = new THREE.Mesh(track(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(topPts), 120, 0.07, 4)), track(new THREE.MeshBasicMaterial({ color: '#ffd400' })));
  g.add(topLine);
  // distance markers
  for (const [phiDeg, label] of [[-45, `${st.lf}`], [0, `${st.cf}`], [45, `${st.rf}`], [-22, `${st.lcf}`], [22, `${st.rcf}`]] as [number, string][]) {
    const phi = (phiDeg * Math.PI) / 180;
    const d = fenceDistance(st, phi) - 0.1;
    const m = new THREE.Mesh(track(new THREE.PlaneGeometry(2.4, 1.2)), track(new THREE.MeshBasicMaterial({ map: track(distanceMarker(label)), transparent: true })));
    m.position.set(Math.sin(phi) * d, wallH * 0.62, -Math.cos(phi) * d);
    m.lookAt(0, wallH * 0.62, 0);
    g.add(m);
  }
  // foul poles
  const poleMat = track(new THREE.MeshStandardMaterial({ color: '#ffd400', emissive: '#665500', roughness: 0.4 }));
  for (const sx of [-1, 1]) {
    const d = sx < 0 ? st.lf : st.rf;
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.15, 0.15, 24, 8)), poleMat);
    pole.position.set((sx * d) / Math.SQRT2, 12, -d / Math.SQRT2);
    pole.castShadow = true;
    g.add(pole);
  }

  // ---- stands ----
  const depth = st.standDepth ?? 46;
  const hasStands = depth > 0;
  const rise = 0.52;
  const standPos: number[] = [];
  const standCol: number[] = [];
  const standIdx: number[] = [];
  const rows = Math.max(2, Math.round((12 * depth) / 46));
  const concrete = new THREE.Color('#7b8088');
  // seat colours by park type (high-school parks: bright alps stands; local parks: plain concrete-and-green)
  const seatA = new THREE.Color(kind === 'highschool' ? '#3f7a3a' : kind === 'local' ? '#5d6b5a' : '#1f3b66');
  const seatB = new THREE.Color(kind === 'highschool' ? '#4b8a45' : kind === 'local' ? '#6a7766' : '#284a80');
  for (let i = 0; i < bnd.length; i++) {
    const p = bnd[i];
    const base = p.fair ? wallH : 1.2;
    const gap = p.fair ? 1.5 : 1.0;
    for (let r = 0; r <= rows; r++) {
      const d = gap + (depth * r) / rows;
      const stepped = Math.floor(r) ;
      standPos.push(p.x + p.nx * d, base + 0.6 + d * rise + (stepped % 2) * 0.0, p.z + p.nz * d);
      const c = r % 2 === 0 ? seatA : seatB;
      const col = r === 0 ? concrete : c;
      standCol.push(col.r, col.g, col.b);
    }
  }
  for (let i = 0; i < bnd.length - 1; i++) {
    for (let r = 0; r < rows; r++) {
      const a = i * (rows + 1) + r;
      const b = (i + 1) * (rows + 1) + r;
      standIdx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const standGeo = track(new THREE.BufferGeometry());
  standGeo.setAttribute('position', new THREE.Float32BufferAttribute(standPos, 3));
  standGeo.setAttribute('color', new THREE.Float32BufferAttribute(standCol, 3));
  standGeo.setIndex(standIdx);
  standGeo.computeVertexNormals();
  const stands = new THREE.Mesh(standGeo, track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })));
  stands.receiveShadow = q.shadows;
  if (hasStands) g.add(stands);
  // front wall of stands (fills the gap between fence and first row)
  // roof ring over the upper deck behind home
  const roofPts: number[] = [];
  const roofIdx: number[] = [];
  const behind = bnd.filter((p) => !p.fair);
  behind.forEach((p) => {
    const d0 = depth * 0.6;
    const d1 = depth + 4;
    roofPts.push(p.x + p.nx * d0, 34, p.z + p.nz * d0, p.x + p.nx * d1, 32, p.z + p.nz * d1);
  });
  for (let i = 0; i < behind.length - 1; i++) {
    const a = i * 2;
    if (Math.hypot(behind[i].x - behind[i + 1].x, behind[i].z - behind[i + 1].z) > 20) continue;
    roofIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const roofGeo = track(new THREE.BufferGeometry());
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPts, 3));
  roofGeo.setIndex(roofIdx);
  roofGeo.computeVertexNormals();
  if (kind === 'pro') g.add(new THREE.Mesh(roofGeo, track(new THREE.MeshStandardMaterial({ color: '#d9dde3', roughness: 0.6, side: THREE.DoubleSide }))));
  // ---- dome roof: a shallow shell over the whole park with ribs and ceiling lights ----
  if (dome) {
    const R = 260;
    const shell = new THREE.Mesh(
      track(new THREE.SphereGeometry(R, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2)),
      track(new THREE.MeshStandardMaterial({ color: '#e9edf2', roughness: 0.85, side: THREE.BackSide })),
    );
    shell.scale.set(1, 0.32, 1);
    shell.position.set(0, -6, -55);
    g.add(shell);
    const ribMat = track(new THREE.MeshBasicMaterial({ color: '#b9c1cc' }));
    for (let i = 0; i < 16; i++) {
      const rib = new THREE.Mesh(track(new THREE.TorusGeometry(R - 1, 0.6, 4, 48, Math.PI)), ribMat);
      rib.scale.set(1, 0.32, 1);
      rib.rotation.y = (i / 16) * Math.PI;
      rib.position.set(0, -6, -55);
      g.add(rib);
    }
    const ringMat = track(new THREE.MeshBasicMaterial({ color: '#fffbe8' }));
    for (const rr of [70, 120]) {
      const ring = new THREE.Mesh(track(new THREE.TorusGeometry(rr, 0.9, 4, 64)), ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, -6 + 0.32 * Math.sqrt(R * R - rr * rr) - 2, -55);
      g.add(ring);
    }
  }

  // ---- crowd (instanced, animated in the vertex shader) ----
  const crowdGeo = track(new THREE.BoxGeometry(0.45, 0.75, 0.35));
  crowdGeo.translate(0, 0.37, 0);
  const crowdMat = track(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
  const crowdUniforms = { uTime: { value: 0 }, uExcite: { value: 0.15 } };
  crowdMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = crowdUniforms.uTime;
    sh.uniforms.uExcite = crowdUniforms.uExcite;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uExcite;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float fid = float(gl_InstanceID);
        float ph = fract(sin(fid*12.9898)*43758.5453);
        float jump = max(0.0, sin(uTime*(6.0+ph*4.0) + ph*30.0)) * uExcite * (0.25 + ph*0.6);
        transformed.y += jump + sin(uTime*1.3+ph*20.0)*0.03;
        transformed.x += sin(uTime*2.0+ph*10.0)*0.03;`);
  };
  // capacity for the highest quality; lower qualities just draw fewer instances (positions are random, so any prefix is spread evenly)
  const fill = hasStands ? Math.min(1.2, st.capacity / 38000) : 0;
  const crowdCap = Math.max(1, Math.round(Math.max(q.crowd, QUALITY.ultra.crowd) * fill));
  const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdCap);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let n = 0;
  const palette = crowdColors.length ? crowdColors : ['#ffffff'];
  for (let k = 0; hasStands && k < crowdCap * 4 && n < crowdCap; k++) {
    const i = Math.floor(Math.random() * (bnd.length - 1));
    const u = Math.random();
    const a = bnd[i];
    const b = bnd[i + 1];
    if (Math.hypot(a.x - b.x, a.z - b.z) > 20) continue;
    const px = a.x + (b.x - a.x) * u;
    const pz = a.z + (b.z - a.z) * u;
    const nx = a.nx + (b.nx - a.nx) * u;
    const nz = a.nz + (b.nz - a.nz) * u;
    const fair = a.fair && b.fair;
    const gap = fair ? 1.5 : 1.0;
    const d = gap + 1.2 + Math.random() * (depth - 3);
    const base = fair ? wallH : 1.2;
    dummy.position.set(px + nx * d, base + 0.6 + d * rise, pz + nz * d);
    dummy.lookAt(0, dummy.position.y, -30);
    dummy.scale.set(0.9 + Math.random() * 0.3, 0.9 + Math.random() * 0.3, 1);
    dummy.updateMatrix();
    crowd.setMatrixAt(n, dummy.matrix);
    const r = Math.random();
    col.set(r < 0.45 ? palette[Math.floor(Math.random() * palette.length)] : ['#f2f2f2', '#2b2b2b', '#4a6fa5', '#c0392b', '#e8c39e', '#7f8c8d'][Math.floor(Math.random() * 6)]);
    crowd.setColorAt(n, col);
    n++;
  }
  const crowdPlaced = n;
  crowd.count = Math.min(n, Math.round(q.crowd * fill));
  crowd.instanceMatrix.needsUpdate = true;
  if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
  crowd.frustumCulled = false;
  g.add(crowd);

  // ---- dugouts ----
  const dugMat = track(new THREE.MeshStandardMaterial({ color: '#30343a', roughness: 0.8 }));
  const roofMat = track(new THREE.MeshStandardMaterial({ color: '#1d4e89', roughness: 0.6 }));
  for (const sx of [-1, 1]) {
    const dg = new THREE.Group();
    const back = new THREE.Mesh(track(new THREE.BoxGeometry(14, 2.4, 0.4)), dugMat);
    back.position.set(0, 1.2, -1.6);
    dg.add(back);
    const roof = new THREE.Mesh(track(new THREE.BoxGeometry(14.4, 0.25, 3.4)), roofMat);
    roof.position.set(0, 2.45, 0);
    roof.castShadow = true;
    dg.add(roof);
    const bench = new THREE.Mesh(track(new THREE.BoxGeometry(12, 0.45, 0.5)), track(new THREE.MeshStandardMaterial({ color: '#8d6e4f' })));
    bench.position.set(0, 0.22, -1.1);
    dg.add(bench);
    const rail = new THREE.Mesh(track(new THREE.BoxGeometry(14, 0.08, 0.08)), white);
    rail.position.set(0, 1.0, 1.6);
    dg.add(rail);
    // place along foul line 18-30m from home, set back into foul territory
    const along = 24;
    const off = 13;
    const lx = sx * (along / Math.SQRT2 + off / Math.SQRT2);
    const lz = -along / Math.SQRT2 + off / Math.SQRT2;
    dg.position.set(lx, -0.3, lz);
    dg.rotation.y = sx > 0 ? -Math.PI / 4 + Math.PI : Math.PI / 4 + Math.PI;
    dg.lookAt(0, -0.3, -40);
    g.add(dg);
  }
  // ---- bullpens (foul territory down the lines) ----
  for (const sx of [-1, 1]) {
    const along = (sx < 0 ? st.lf : st.rf) - 28;
    const off = 11;
    const cx = sx * (along / Math.SQRT2 + off / Math.SQRT2);
    const cz = -along / Math.SQRT2 + off / Math.SQRT2;
    const bm = new THREE.Mesh(track(new THREE.CylinderGeometry(1.4, 2.0, 0.2, 20)), track(new THREE.MeshStandardMaterial({ color: '#b88a5a', roughness: 1 })));
    bm.position.set(cx, 0.1, cz);
    g.add(bm);
  }

  // ---- scoreboard & big screen beyond center field ----
  const sb = makeCanvasTexture(1024, 512);
  track(sb.tex);
  const cfD = st.cf + depth * 0.9;
  const sbMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(34, 17)), track(new THREE.MeshBasicMaterial({ map: sb.tex, toneMapped: false })));
  sbMesh.position.set(-24, st.fenceHeight + depth * rise + 14, -cfD);
  sbMesh.lookAt(0, 8, 0);
  g.add(sbMesh);
  const sbFrame = new THREE.Mesh(track(new THREE.BoxGeometry(36, 19, 1)), dugMat);
  sbFrame.position.copy(sbMesh.position).add(new THREE.Vector3(0, 0, -0.6));
  sbFrame.lookAt(0, 8, 0);
  sbFrame.position.addScaledVector(new THREE.Vector3().subVectors(new THREE.Vector3(0, 8, 0), sbMesh.position).normalize(), -0.6);
  g.add(sbFrame);
  const screenText = makeCanvasTexture(512, 256);
  track(screenText.tex);
  const target = track(new THREE.WebGLRenderTarget(512, 288));
  const screenMat = track(new THREE.MeshBasicMaterial({ map: q.bigScreen ? target.texture : screenText.tex, toneMapped: false }));
  const screen = new THREE.Mesh(track(new THREE.PlaneGeometry(30, 16.9)), screenMat);
  screen.position.set(24, st.fenceHeight + depth * rise + 14, -cfD + 4);
  screen.lookAt(0, 8, 0);
  const hasScreen = st.screen !== false;
  if (hasScreen) g.add(screen);
  const scFrame = new THREE.Mesh(track(new THREE.BoxGeometry(32, 19, 1)), dugMat);
  scFrame.position.copy(screen.position);
  scFrame.lookAt(0, 8, 0);
  scFrame.position.addScaledVector(new THREE.Vector3().subVectors(new THREE.Vector3(0, 8, 0), screen.position).normalize(), -0.6);
  if (hasScreen) g.add(scFrame);

  // ---- light towers ----
  const towerMat = track(new THREE.MeshStandardMaterial({ color: '#5d6570', roughness: 0.6, metalness: 0.4 }));
  const lampMat = track(new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: time === 'night' ? '#fffbe8' : '#888888', emissiveIntensity: time === 'night' ? 2.2 : 0.4 }));
  const towerAngles = dome ? [] : kind === 'pro' ? [-70, -40, -12, 12, 40, 70, 160, -160] : kind === 'highschool' ? [-60, -20, 20, 60, 150, -150] : [-55, 55, 140, -140];
  const towerH = kind === 'pro' ? 50 : 32;
  for (const a of towerAngles) {
    const phi = (a * Math.PI) / 180;
    const d = Math.abs(a) > 100 ? (kind === 'pro' ? 80 : 50) : fenceDistance(st, Math.max(-0.78, Math.min(0.78, phi))) + depth + 6;
    const x = Math.sin(phi) * d;
    const z = -Math.cos(phi) * d;
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.6, 0.9, towerH, 8)), towerMat);
    pole.position.set(x, towerH / 2, z);
    g.add(pole);
    const panel = new THREE.Mesh(track(new THREE.BoxGeometry(kind === 'pro' ? 12 : 8, kind === 'pro' ? 6 : 4, 0.8)), lampMat);
    panel.position.set(x, towerH + 2, z);
    panel.lookAt(0, 0, -45);
    g.add(panel);
  }

  // ---- lights ----
  const hemi = new THREE.HemisphereLight(sky.top, '#3a5a2a', sky.hemi);
  g.add(hemi);
  const sun = new THREE.DirectionalLight(sky.sun, sky.sunI);
  if (dome) sun.position.set(10, 160, -20);
  else if (time === 'night') sun.position.set(30, 120, 40);
  else if (time === 'evening') sun.position.set(-160, 45, -60);
  else if (time === 'morning') sun.position.set(150, 55, 20);
  else sun.position.set(-70, 140, 50);
  sun.target.position.set(0, 0, -45);
  sun.castShadow = q.shadows;
  sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -90; sc.right = 90; sc.top = 90; sc.bottom = -90; sc.near = 10; sc.far = 400;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  g.add(sun);
  g.add(sun.target);
  if (lit) {
    const fill = new THREE.DirectionalLight('#cfd8ff', 0.8);
    fill.position.set(-60, 90, -120);
    g.add(fill);
  }

  // ---- rain: streaks falling around the infield/camera area, recycled every frame ----
  let rain: THREE.LineSegments | null = null;
  const rainN = weather === 'rain' ? Math.round(q.crowd / 2) + 600 : 0;
  const rainVel = 22;
  if (rainN) {
    const pos = new Float32Array(rainN * 6);
    for (let i = 0; i < rainN; i++) {
      const x = (Math.random() - 0.5) * 160;
      const y = Math.random() * 40;
      const z = 20 - Math.random() * 150;
      pos.set([x, y, z, x + 0.05, y + 0.9, z + 0.05], i * 6);
    }
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    rain = new THREE.LineSegments(geo, track(new THREE.LineBasicMaterial({ color: '#c8d4e4', transparent: true, opacity: 0.45 })));
    rain.frustumCulled = false;
    g.add(rain);
  }

  return {
    group: g,
    hasScreen,
    scoreboard: sb,
    screen: { mesh: screen, target, textTex: screenText },
    sun,
    update(t: number, dt: number) {
      crowdUniforms.uTime.value = t;
      if (rain) {
        const a = rain.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = a.array as Float32Array;
        const dy = rainVel * Math.min(dt, 0.1);
        for (let i = 0; i < rainN; i++) {
          const o = i * 6;
          arr[o + 1] -= dy; arr[o + 4] -= dy;
          if (arr[o + 1] < 0) { arr[o + 1] += 40; arr[o + 4] += 40; }
        }
        a.needsUpdate = true;
      }
    },
    setExcite(v: number) {
      crowdUniforms.uExcite.value = v;
    },
    applyQuality(nq: QualityProfile) {
      crowd.count = Math.min(crowdPlaced, Math.round(nq.crowd * fill));
      screenMat.map = nq.bigScreen ? target.texture : screenText.tex;
      screenMat.needsUpdate = true;
      if (sun.shadow.mapSize.x !== nq.shadowMapSize) {
        sun.shadow.mapSize.set(nq.shadowMapSize, nq.shadowMapSize);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
    crowdCount: () => crowd.count,
    dispose() {
      for (const d of disposables) d.dispose();
      crowd.dispose();
    },
  };
}
