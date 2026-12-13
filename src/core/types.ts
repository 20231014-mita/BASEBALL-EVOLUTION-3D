// ===== Core data types for BASEBALL EVOLUTION 3D =====

export type Hand = 'L' | 'R';
export type FieldPos = 'P' | 'C' | '1B' | '2B' | '3B' | 'SS' | 'LF' | 'CF' | 'RF';
export type Position = FieldPos | 'DH';
export const FIELD_POSITIONS: FieldPos[] = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
export const POS_LABEL: Record<Position, string> = {
  P: '投', C: '捕', '1B': '一', '2B': '二', '3B': '三', SS: '遊', LF: '左', CF: '中', RF: '右', DH: '指',
};

export type PitchType =
  | 'FF' // ストレート
  | 'TS' // ツーシーム
  | 'CT' // カットボール
  | 'SL' // スライダー
  | 'CU' // カーブ
  | 'FK' // フォーク
  | 'CH' // チェンジアップ
  | 'SI' // シンカー
  | 'SP' // スプリット
  | 'KN'; // ナックル

export const PITCH_NAMES: Record<PitchType, string> = {
  FF: 'ストレート', TS: 'ツーシーム', CT: 'カットボール', SL: 'スライダー', CU: 'カーブ',
  FK: 'フォーク', CH: 'チェンジアップ', SI: 'シンカー', SP: 'スプリット', KN: 'ナックル',
};
export const ALL_PITCHES: PitchType[] = ['FF', 'TS', 'CT', 'SL', 'CU', 'FK', 'CH', 'SI', 'SP', 'KN'];

export interface BatRatings {
  contact: number; // ミート
  power: number; // パワー
  speed: number; // 走力
  arm: number; // 肩力
  fielding: number; // 守備力
  catching: number; // 捕球
  eye: number; // 選球眼
  mental: number; // 精神力
  vsLeft: number; // 対左投手
  clutch: number; // チャンス
}

export interface PitchRatings {
  velocity: number; // 最高球速 km/h
  control: number; // コントロール
  stamina: number; // スタミナ
  breaking: number; // 変化球
  kRate: number; // 奪三振
  mental: number; // 精神力 / 対ピンチ
  fielding: number; // 守備
}

export interface PitchArsenal {
  type: PitchType;
  level: number; // 1-7 変化量
}

export type GrowthType = 'early' | 'normal' | 'late';
export const GROWTH_LABEL: Record<GrowthType, string> = { early: '早熟', normal: '普通', late: '晩成' };

export interface Appearance {
  skin: number; // 0-3
  hair: number; // 0-4 color index
  height: number; // cm
  build: number; // 0.85 - 1.2 width scale
  beard: boolean;
}

export interface BatStats {
  G: number; PA: number; AB: number; H: number; D: number; T: number; HR: number; RBI: number; R: number;
  BB: number; SO: number; HBP: number; SB: number; CS: number; SF: number; SH: number; GDP: number; E: number;
}
export interface PitStats {
  G: number; GS: number; W: number; L: number; SV: number; HLD: number; OUTS: number; H: number; R: number; ER: number;
  BB: number; SO: number; HR: number; HBP: number; NP: number; CG: number; SHO: number;
}

export interface Player {
  id: string;
  name: string; // 表示名 (姓 名)
  number: number;
  age: number;
  bats: Hand | 'S';
  throws: Hand;
  pos: Position; // 主ポジション
  subPos: FieldPos[]; // サブポジション
  isPitcher: boolean;
  role?: 'SP' | 'RP' | 'CL';
  bat: BatRatings;
  /** 弾道 1-4: typical launch height of batted balls */
  traj?: number;
  pit?: PitchRatings;
  pitches: PitchArsenal[];
  level: number;
  xp: number;
  points: number; // 能力ポイント
  potential: number; // 1-100 (潜在能力)
  growth: GrowthType;
  condition: number; // 1(絶不調)-5(絶好調)
  fatigue: number; // 0-100
  abilities: string[]; // special ability ids
  appearance: Appearance;
  season: { bat: BatStats; pit: PitStats };
  career: { bat: BatStats; pit: PitStats };
  history: { year: number; teamId: string; bat: BatStats; pit: PitStats }[];
  titles: string[];
  retired?: boolean;
  isUserCreated?: boolean;
  injuryDays?: number;
  salary?: number;
}

export interface TeamColors {
  primary: string; // uniform main
  secondary: string; // cap / sleeves
  accent: string; // numbers / trim
}

export interface TeamLogo {
  shape: 'circle' | 'shield' | 'diamond' | 'star' | 'hex';
  text: string; // 1-3 letters
  bg: string;
  fg: string;
}

export interface LineupSlot {
  playerId: string;
  pos: Position;
}

export interface Team {
  id: string;
  city: string;
  name: string;
  short: string; // 2-4 chars
  colors: TeamColors;
  logo: TeamLogo;
  roster: string[]; // player ids
  lineup: LineupSlot[]; // 9 slots (DH lineup)
  lineupNoDH: LineupSlot[]; // 9 slots (pitcher bats)
  rotation: string[]; // 5 starter ids
  bullpen: string[]; // reliever ids (last = closer)
  rotationIndex: number;
  isUser?: boolean;
  stadium: number;
}

export function emptyBat(): BatStats {
  return { G: 0, PA: 0, AB: 0, H: 0, D: 0, T: 0, HR: 0, RBI: 0, R: 0, BB: 0, SO: 0, HBP: 0, SB: 0, CS: 0, SF: 0, SH: 0, GDP: 0, E: 0 };
}
export function emptyPit(): PitStats {
  return { G: 0, GS: 0, W: 0, L: 0, SV: 0, HLD: 0, OUTS: 0, H: 0, R: 0, ER: 0, BB: 0, SO: 0, HR: 0, HBP: 0, NP: 0, CG: 0, SHO: 0 };
}
export function addBat(a: BatStats, b: BatStats): void {
  (Object.keys(a) as (keyof BatStats)[]).forEach((k) => (a[k] += b[k] || 0));
}
export function addPit(a: PitStats, b: PitStats): void {
  (Object.keys(a) as (keyof PitStats)[]).forEach((k) => (a[k] += b[k] || 0));
}

export function avg(s: BatStats): number {
  return s.AB > 0 ? s.H / s.AB : 0;
}
export function obp(s: BatStats): number {
  const d = s.AB + s.BB + s.HBP + s.SF;
  return d > 0 ? (s.H + s.BB + s.HBP) / d : 0;
}
export function slg(s: BatStats): number {
  if (s.AB === 0) return 0;
  const tb = s.H + s.D + 2 * s.T + 3 * s.HR;
  return tb / s.AB;
}
export function era(s: PitStats): number {
  return s.OUTS > 0 ? (s.ER * 27) / s.OUTS : 0;
}
export function ipStr(outs: number): string {
  return `${Math.floor(outs / 3)}${outs % 3 ? '.' + (outs % 3) : ''}`;
}
export function fmt3(n: number): string {
  return n.toFixed(3).replace(/^0/, '');
}

export type Difficulty = 1 | 2 | 3 | 4 | 5;
export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  1: '初心者', 2: 'イージー', 3: 'ノーマル', 4: 'ハード', 5: 'エキスパート',
};

export type TimeOfDay = 'morning' | 'day' | 'evening' | 'night';
export const TIME_LABEL: Record<TimeOfDay, string> = { morning: '朝', day: '昼', evening: '夕方', night: 'ナイター' };

/** 弾道 (1-4). Older saves have none: derive it from power. */
export function trajOf(p: Player): number {
  return p.traj ?? (p.bat.power >= 80 ? 4 : p.bat.power >= 60 ? 3 : p.bat.power >= 30 ? 2 : 1);
}
