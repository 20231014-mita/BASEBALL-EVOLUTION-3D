// Rule-based play analysis (データ分析). Pitch locations from the user's at-bats and pitching are
// accumulated into a 5x5 grid: the inner 3x3 is the strike zone, the outer ring is outside it.
// Advice is derived from simple thresholds — no external AI service is involved.
import type { MatchState } from './match';
import { ZONE } from './physics';

export const GRID = 5;
const cells = () => Array.from({ length: GRID * GRID }, () => 0);

export interface Analysis {
  games: number;
  bat: { seen: number[]; swung: number[] };
  pit: { thrown: number[]; swung: number[]; contact: number[]; types: Record<string, number> };
}

export function emptyAnalysis(): Analysis {
  return { games: 0, bat: { seen: cells(), swung: cells() }, pit: { thrown: cells(), swung: cells(), contact: cells(), types: {} } };
}

function axis(v: number, lo: number, hi: number): number {
  if (v < lo) return 0;
  if (v > hi) return GRID - 1;
  return 1 + Math.min(2, Math.floor(((v - lo) / (hi - lo)) * 3));
}
/** grid index; row 0 = high, column 0 = catcher's left (third-base side) */
export function cellOf(p: { x: number; y: number }): number {
  const col = axis(p.x, ZONE.left, ZONE.right);
  const row = GRID - 1 - axis(p.y, ZONE.bottom, ZONE.top);
  return row * GRID + col;
}
export const isZoneCell = (i: number) => {
  const r = Math.floor(i / GRID), c = i % GRID;
  return r >= 1 && r <= 3 && c >= 1 && c <= 3;
};

/** Repair a stored value (older saves have none; corrupt data must not break the screen). */
export function sanitizeAnalysis(v: unknown): Analysis {
  const a = emptyAnalysis();
  if (!v || typeof v !== 'object') return a;
  const o = v as Partial<Analysis>;
  const arr = (x: unknown) => (Array.isArray(x) && x.length === GRID * GRID ? x.map((n) => (Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0)) : cells());
  a.games = Number.isFinite(o.games) && (o.games as number) >= 0 ? Math.floor(o.games as number) : 0;
  a.bat.seen = arr(o.bat?.seen); a.bat.swung = arr(o.bat?.swung);
  a.pit.thrown = arr(o.pit?.thrown); a.pit.swung = arr(o.pit?.swung); a.pit.contact = arr(o.pit?.contact);
  if (o.pit?.types && typeof o.pit.types === 'object') {
    for (const [k, n] of Object.entries(o.pit.types)) if (typeof k === 'string' && k.length < 24 && Number.isFinite(n) && n > 0) a.pit.types[k] = Math.floor(n);
  }
  return a;
}

/** Add a finished match's logs (mutates `a`). */
export function accumulate(a: Analysis, s: MatchState): Analysis {
  if (!s.humanSwingLog.length && !s.humanPitchLog.length) return a;
  a.games++;
  for (const e of s.humanSwingLog) {
    const i = cellOf(e);
    a.bat.seen[i]++;
    if (e.swung) a.bat.swung[i]++;
  }
  for (const e of s.humanPitchLog) {
    const i = cellOf(e);
    a.pit.thrown[i]++;
    if (e.swung) a.pit.swung[i]++;
    if (e.contact) a.pit.contact[i]++;
    a.pit.types[e.type] = (a.pit.types[e.type] ?? 0) + 1;
  }
  return a;
}

const total = (xs: number[], f: (i: number) => boolean) => xs.reduce((t, n, i) => t + (f(i) ? n : 0), 0);

export interface Summary { chase: number | null; zoneSwing: number | null; whiff: number | null; edge: number | null; pitches: number; seen: number }

export function summarize(a: Analysis): Summary {
  const seenOut = total(a.bat.seen, (i) => !isZoneCell(i));
  const seenIn = total(a.bat.seen, isZoneCell);
  const swOut = total(a.bat.swung, (i) => !isZoneCell(i));
  const swIn = total(a.bat.swung, isZoneCell);
  const sw = total(a.pit.swung, () => true);
  const ct = total(a.pit.contact, () => true);
  const thrown = total(a.pit.thrown, () => true);
  // "edge" = pitches on the zone's border cells or just outside the corners
  const edge = total(a.pit.thrown, (i) => { const r = Math.floor(i / GRID), c = i % GRID; return isZoneCell(i) && (r !== 2 || c !== 2) && (r === 1 || r === 3 || c === 1 || c === 3); });
  return {
    chase: seenOut >= 10 ? swOut / seenOut : null,
    zoneSwing: seenIn >= 10 ? swIn / seenIn : null,
    whiff: sw >= 10 ? 1 - ct / sw : null,
    edge: thrown >= 20 ? edge / thrown : null,
    pitches: thrown,
    seen: seenOut + seenIn,
  };
}

/** Plain-language advice from fixed thresholds. */
export function advice(a: Analysis): string[] {
  const s = summarize(a);
  const out: string[] = [];
  if (s.seen < 20 && s.pitches < 20) return ['データがまだ少ないです。自分で打つ・投げる試合を数試合プレーすると分析できます。'];
  if (s.chase !== null) {
    if (s.chase > 0.4) out.push(`ボール球に手を出す割合が${Math.round(s.chase * 100)}%と高めです。追い込まれるまではストライクゾーンに絞りましょう。`);
    else if (s.chase < 0.2) out.push(`ボール球をよく見極めています（ボール球スイング率${Math.round(s.chase * 100)}%）。`);
  }
  if (s.zoneSwing !== null && s.zoneSwing < 0.5) out.push(`ストライクを見逃す割合が多めです（ゾーン内スイング率${Math.round(s.zoneSwing * 100)}%）。甘い球は積極的に振りましょう。`);
  // weakest / most-swung zone cell for the batter
  let hot = -1;
  for (let i = 0; i < GRID * GRID; i++) if (isZoneCell(i) && a.bat.seen[i] >= 5 && (hot < 0 || a.bat.swung[i] / a.bat.seen[i] > a.bat.swung[hot] / a.bat.seen[hot])) hot = i;
  if (hot >= 0) out.push(`よく振っているコース：${cellName(hot)}。`);
  if (s.whiff !== null) {
    if (s.whiff > 0.3) out.push(`投球では空振りがよく取れています（空振り率${Math.round(s.whiff * 100)}%）。`);
    else if (s.whiff < 0.15) out.push(`投球が当てられやすい傾向です（空振り率${Math.round(s.whiff * 100)}%）。変化球やコースの出し入れを増やしましょう。`);
  }
  if (s.edge !== null && s.edge < 0.45) out.push(`ゾーンの真ん中付近への投球が多めです（四隅・ふち${Math.round(s.edge * 100)}%）。`);
  const types = Object.entries(a.pit.types).sort((x, y) => y[1] - x[1]);
  if (s.pitches >= 30 && types.length && types[0][1] / s.pitches > 0.7) out.push('同じ球種に偏っています。配球を散らすと打たれにくくなります。');
  if (!out.length) out.push('目立った課題は見つかりませんでした。この調子でプレーを続けましょう。');
  return out;
}

export function cellName(i: number): string {
  const r = Math.floor(i / GRID), c = i % GRID;
  const v = ['高め', '高め', '真ん中', '低め', '低め'][r];
  const h = ['三塁側', '三塁側', '真ん中', '一塁側', '一塁側'][c];
  return r === 2 && c === 2 ? 'ど真ん中' : `${v}・${h}`;
}
