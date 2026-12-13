// Procedurally generated canvas textures (no external image assets needed).
import * as THREE from 'three';
import { BASES, type StadiumSpec, fenceDistance } from '../core/field';
import type { TeamLogo } from '../core/types';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function noise(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number, seed = 1) {
  const img = ctx.getImageData(0, 0, w, h);
  let s = seed;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const n = ((s / 2147483647) - 0.5) * amount;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n * 0.6));
  }
  ctx.putImageData(img, 0, 0);
}

export const FIELD_TEX_SIZE = 280; // meters covered by the field texture (centered at x=0, z=-115)
export const FIELD_CENTER_Z = -112;

/** Top-down field texture: mowed grass, infield dirt, base paths, warning track. */
export function fieldTexture(st: StadiumSpec, res: number): THREE.CanvasTexture {
  const [c, ctx] = canvas(res, res);
  const S = res / FIELD_TEX_SIZE;
  const tx = (x: number) => (x + FIELD_TEX_SIZE / 2) * S;
  const tz = (z: number) => (z - FIELD_CENTER_Z + FIELD_TEX_SIZE / 2) * S;
  // base grass
  ctx.fillStyle = '#2f6b2a';
  ctx.fillRect(0, 0, res, res);
  // mowing pattern: checkerboard rotated
  ctx.save();
  ctx.translate(tx(0), tz(0));
  ctx.rotate(Math.PI / 4);
  const stripe = 6 * S;
  for (let i = -60; i < 60; i++) {
    for (let j = -60; j < 60; j++) {
      if ((i + j) % 2 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.045)';
        ctx.fillRect(i * stripe, j * stripe, stripe, stripe);
      }
    }
  }
  ctx.restore();
  // warning track along the fence
  ctx.beginPath();
  for (let a = -45; a <= 45; a += 1) {
    const phi = (a * Math.PI) / 180;
    const d = fenceDistance(st, phi);
    const x = Math.sin(phi) * d;
    const z = -Math.cos(phi) * d;
    if (a === -45) ctx.moveTo(tx(x), tz(z)); else ctx.lineTo(tx(x), tz(z));
  }
  for (let a = 45; a >= -45; a -= 1) {
    const phi = (a * Math.PI) / 180;
    const d = fenceDistance(st, phi) - 4.5;
    ctx.lineTo(tx(Math.sin(phi) * d), tz(-Math.cos(phi) * d));
  }
  ctx.closePath();
  ctx.fillStyle = '#8a6a48';
  ctx.fill();
  // infield dirt: arc of radius 29 from the mound center + base paths
  const dirt = '#b88a5a';
  ctx.fillStyle = dirt;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(tx(0), tz(2));
  ctx.lineTo(tx(-60), tz(-58));
  ctx.lineTo(tx(60), tz(-58));
  ctx.closePath();
  ctx.clip();
  ctx.beginPath();
  ctx.arc(tx(0), tz(-18.4), 29 * S, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // infield grass (inner diamond)
  ctx.fillStyle = '#336f2c';
  ctx.beginPath();
  const inset = 1.6;
  const pts = [
    { x: 0, z: -inset * 2.2 }, { x: BASES[1].x - inset, z: BASES[1].z }, { x: 0, z: BASES[2].z + inset }, { x: BASES[3].x + inset, z: BASES[3].z },
  ];
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(tx(p.x), tz(p.z)) : ctx.lineTo(tx(p.x), tz(p.z))));
  ctx.closePath();
  ctx.fill();
  // mound and home plate circle
  ctx.fillStyle = dirt;
  ctx.beginPath(); ctx.arc(tx(0), tz(-18.44), 2.75 * S, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(tx(0), tz(0), 4.0 * S, 0, Math.PI * 2); ctx.fill();
  // base cutouts
  for (const b of BASES.slice(1)) { ctx.beginPath(); ctx.arc(tx(b.x), tz(b.z), 2.2 * S, 0, Math.PI * 2); ctx.fill(); }
  // running lane from home to first
  ctx.strokeStyle = dirt;
  ctx.lineWidth = 1.2 * S;
  ctx.beginPath(); ctx.moveTo(tx(0), tz(0)); ctx.lineTo(tx(BASES[1].x), tz(BASES[1].z)); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(tx(0), tz(0)); ctx.lineTo(tx(BASES[3].x), tz(BASES[3].z)); ctx.stroke();
  // chalk lines
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = Math.max(1, 0.1 * S);
  const lfD = st.lf;
  const rfD = st.rf;
  ctx.beginPath(); ctx.moveTo(tx(0), tz(0)); ctx.lineTo(tx(-lfD / Math.SQRT2), tz(-lfD / Math.SQRT2)); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(tx(0), tz(0)); ctx.lineTo(tx(rfD / Math.SQRT2), tz(-rfD / Math.SQRT2)); ctx.stroke();
  // batter's boxes & catcher's box
  ctx.lineWidth = Math.max(1, 0.08 * S);
  for (const sx of [-1, 1]) ctx.strokeRect(tx(sx * 0.9 - 0.6), tz(-0.9), 1.2 * S, 1.8 * S);
  ctx.strokeRect(tx(-0.55), tz(0.6), 1.1 * S, 2.2 * S);
  // on-deck circles
  ctx.fillStyle = 'rgba(180,140,90,0.9)';
  for (const sx of [-1, 1]) { ctx.beginPath(); ctx.arc(tx(sx * 11), tz(6), 0.9 * S, 0, Math.PI * 2); ctx.fill(); }
  noise(ctx, res, res, 18, 7);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function grassDetailTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6000; i++) {
    const v = 100 + Math.random() * 80;
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 1, 2 + Math.random() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function numberTexture(num: number, name: string, color: string, bg = 'rgba(0,0,0,0)'): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.font = 'bold 15px sans-serif';
  ctx.fillText(name.split(' ')[0].slice(0, 6), 64, 22);
  ctx.font = 'bold 78px "Arial Black", Impact, sans-serif';
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 4;
  ctx.strokeText(String(num), 64, 104);
  ctx.fillText(String(num), 64, 104);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function drawLogo(ctx: CanvasRenderingContext2D, logo: TeamLogo, x: number, y: number, size: number) {
  const r = size / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = logo.bg;
  ctx.strokeStyle = logo.fg;
  ctx.lineWidth = size * 0.06;
  ctx.beginPath();
  switch (logo.shape) {
    case 'circle': ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2); break;
    case 'shield':
      ctx.moveTo(-r * 0.8, -r * 0.85); ctx.lineTo(r * 0.8, -r * 0.85); ctx.lineTo(r * 0.8, 0); ctx.quadraticCurveTo(r * 0.6, r * 0.7, 0, r * 0.95);
      ctx.quadraticCurveTo(-r * 0.6, r * 0.7, -r * 0.8, 0); ctx.closePath(); break;
    case 'diamond': ctx.moveTo(0, -r * 0.95); ctx.lineTo(r * 0.95, 0); ctx.lineTo(0, r * 0.95); ctx.lineTo(-r * 0.95, 0); ctx.closePath(); break;
    case 'hex':
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 - Math.PI / 2; if (i === 0) ctx.moveTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92); else ctx.lineTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92); }
      ctx.closePath(); break;
    case 'star':
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 - Math.PI / 2; const rr = i % 2 === 0 ? r * 0.98 : r * 0.5; if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      ctx.closePath(); break;
  }
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = logo.fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const txt = logo.text.slice(0, 3);
  ctx.font = `900 ${size * (txt.length > 2 ? 0.3 : 0.4)}px "Arial Black", Impact, sans-serif`;
  ctx.fillText(txt, 0, size * 0.02);
  ctx.restore();
}

export function logoTexture(logo: TeamLogo, size = 128): THREE.CanvasTexture {
  const [c, ctx] = canvas(size, size);
  drawLogo(ctx, logo, size / 2, size / 2, size * 0.95);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function adBoardTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(1024, 64);
  const ads = ['EVOLUTION', 'BASEBALL 3D', 'HOME RUN!', 'PLAY BALL', 'NICE PLAY', 'FAN ZONE', 'STRIKE', 'GO GO GO'];
  const colors = ['#0b3d91', '#c8102e', '#111', '#2e7d32', '#ff8f00', '#6a1b9a', '#00838f', '#37474f'];
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = colors[i];
    ctx.fillRect(i * 128, 0, 128, 64);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ads[i], i * 128 + 64, 32);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

export function distanceMarker(text: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 64);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 44px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeCanvasTexture(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture } {
  const [c, ctx] = canvas(w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas: c, ctx, tex };
}
