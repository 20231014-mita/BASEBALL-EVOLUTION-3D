// Player growth: experience, levels, training menus, ability points, aging.
import { ABILITY_MAP, has } from './abilities';
import { Rng, clamp } from './rng';
import type { BatRatings, BatStats, PitchRatings, PitStats, Player, PitchType } from './types';
import { trajOf } from './types';

export function xpToNext(level: number): number {
  return 80 + level * 35;
}

export function overall(p: Player): number {
  if (p.isPitcher && p.pit) {
    const v = (p.pit.velocity - 120) * 1.4; // 120km/h -> 0, 160 -> 56
    const brk = p.pitches.reduce((a, b) => a + b.level, 0) * 2.2;
    return Math.round(clamp((v + p.pit.control + p.pit.stamina * 0.6 + p.pit.breaking * 0.6 + brk + p.pit.kRate * 0.3) / 3.6, 1, 99));
  }
  const b = p.bat;
  return Math.round(clamp((b.contact * 1.3 + b.power * 1.3 + b.speed * 0.7 + b.arm * 0.5 + b.fielding * 0.8 + b.catching * 0.4 + b.eye * 0.5) / 5.5, 1, 99));
}

export function rankLetter(v: number): string {
  if (v >= 90) return 'S';
  if (v >= 80) return 'A';
  if (v >= 70) return 'B';
  if (v >= 60) return 'C';
  if (v >= 50) return 'D';
  if (v >= 40) return 'E';
  if (v >= 20) return 'F';
  return 'G';
}

/** Growth multiplier by age & growth type (1 = normal growth). */
export function ageGrowth(p: Player): number {
  const peak = p.growth === 'early' ? 24 : p.growth === 'late' ? 30 : 27;
  const a = p.age;
  if (a <= peak - 4) return 1.25;
  if (a <= peak) return 1.0;
  if (a <= peak + 4) return 0.6;
  return 0.25;
}

export function potentialMul(p: Player): number {
  // players near their potential cap grow slower
  const ovr = overall(p);
  const cap = 45 + p.potential * 0.55;
  if (ovr >= cap) return 0.25;
  return 0.6 + clamp((cap - ovr) / 30, 0, 0.9);
}

/** Add experience. Returns number of levels gained. */
export function gainXp(p: Player, amount: number): number {
  p.xp += Math.round(amount * (0.8 + ageGrowth(p) * 0.3));
  let gained = 0;
  while (p.xp >= xpToNext(p.level) && p.level < 99) {
    p.xp -= xpToNext(p.level);
    p.level++;
    gained++;
    p.points += 12 + Math.round(p.potential / 12);
  }
  return gained;
}

export interface TrainingMenu {
  id: string;
  name: string;
  desc: string;
  forPitcher: boolean | 'both';
  bat?: Partial<Record<keyof BatRatings, number>>;
  pit?: Partial<Record<keyof PitchRatings, number>>;
  pitchLevel?: boolean;
  fatigue: number; // + fatigue
  xp: number;
}

export const TRAINING_MENUS: TrainingMenu[] = [
  { id: 'batting', name: '打撃練習', desc: 'ミート・選球眼アップ', forPitcher: false, bat: { contact: 1.2, eye: 0.6 }, fatigue: 14, xp: 30 },
  { id: 'power', name: '筋力トレーニング', desc: 'パワー・肩力アップ', forPitcher: 'both', bat: { power: 1.3, arm: 0.4 }, pit: { velocity: 0.35 }, fatigue: 18, xp: 32 },
  { id: 'running', name: '走塁練習', desc: '走力アップ', forPitcher: 'both', bat: { speed: 1.3 }, pit: { stamina: 0.4 }, fatigue: 14, xp: 28 },
  { id: 'defense', name: '守備練習', desc: '守備力・捕球アップ', forPitcher: 'both', bat: { fielding: 1.1, catching: 0.8 }, pit: { fielding: 1.0 }, fatigue: 12, xp: 28 },
  { id: 'throwing', name: '送球練習', desc: '肩力アップ', forPitcher: false, bat: { arm: 1.3 }, fatigue: 12, xp: 26 },
  { id: 'mental', name: 'メンタル', desc: '精神力・チャンス・対左アップ', forPitcher: 'both', bat: { mental: 1.0, clutch: 0.7, vsLeft: 0.6 }, pit: { mental: 1.2 }, fatigue: 6, xp: 22 },
  { id: 'velocity', name: '球速アップ', desc: '球速・奪三振アップ', forPitcher: true, pit: { velocity: 0.7, kRate: 0.6 }, fatigue: 18, xp: 32 },
  { id: 'control', name: 'コントロール', desc: '制球力アップ', forPitcher: true, pit: { control: 1.3 }, fatigue: 12, xp: 28 },
  { id: 'stamina', name: '走り込み', desc: 'スタミナアップ', forPitcher: true, pit: { stamina: 1.4 }, fatigue: 16, xp: 28 },
  { id: 'breaking', name: '変化球練習', desc: '変化球・変化量アップ', forPitcher: true, pit: { breaking: 1.0, kRate: 0.3 }, pitchLevel: true, fatigue: 14, xp: 30 },
  { id: 'rest', name: '休養', desc: '疲労回復・調子アップ', forPitcher: 'both', fatigue: -40, xp: 5 },
];

export interface TrainingResult { changes: string[]; levelUps: number; injured: boolean }

export const BAT_LABEL: Record<keyof BatRatings, string> = {
  contact: 'ミート', power: 'パワー', speed: '走力', arm: '肩力', fielding: '守備力', catching: '捕球', eye: '選球眼', mental: '精神力', vsLeft: '対左投手', clutch: 'チャンス',
};
export const PIT_LABEL: Record<keyof PitchRatings, string> = {
  velocity: '球速', control: 'コントロール', stamina: 'スタミナ', breaking: '変化球', kRate: '奪三振', mental: '精神力', fielding: '守備',
};

export function applyTraining(p: Player, menuId: string, rng: Rng, intensity = 1): TrainingResult {
  const menu = TRAINING_MENUS.find((m) => m.id === menuId)!;
  const res: TrainingResult = { changes: [], levelUps: 0, injured: false };
  if (menu.id === 'rest') {
    p.fatigue = clamp(p.fatigue - 40, 0, 100);
    if (rng.chance(0.5)) p.condition = clamp(p.condition + 1, 1, 5);
    res.changes.push('疲労が回復した');
    res.levelUps = gainXp(p, menu.xp);
    return res;
  }
  // injury risk when exhausted
  if (p.fatigue > 75 && rng.chance((p.fatigue - 70) / 120)) {
    p.injuryDays = rng.int(3, 12);
    res.injured = true;
    res.changes.push(`ケガをしてしまった（全治${p.injuryDays}日）`);
    p.fatigue = clamp(p.fatigue + 10, 0, 100);
    return res;
  }
  const mul = ageGrowth(p) * potentialMul(p) * (0.7 + p.condition * 0.12) * (p.fatigue > 60 ? 0.6 : 1) * intensity;
  const apply = (cur: number, rate: number, cap = 99) => {
    const gain = rate * mul * rng.range(0.6, 1.5);
    return clamp(cur + gain, 1, cap);
  };
  if (menu.bat && !(p.isPitcher && menu.forPitcher === false)) {
    for (const [k, rate] of Object.entries(menu.bat) as [keyof BatRatings, number][]) {
      const before = Math.floor(p.bat[k]);
      p.bat[k] = apply(p.bat[k], rate);
      const d = Math.floor(p.bat[k]) - before;
      if (d > 0) res.changes.push(`${BAT_LABEL[k]} +${d}`);
    }
  }
  if (menu.pit && p.pit) {
    for (const [k, rate] of Object.entries(menu.pit) as [keyof PitchRatings, number][]) {
      const cap = k === 'velocity' ? 165 : 99;
      const before = Math.floor(p.pit[k]);
      p.pit[k] = apply(p.pit[k], rate, cap);
      const d = Math.floor(p.pit[k]) - before;
      if (d > 0) res.changes.push(`${PIT_LABEL[k]} +${d}${k === 'velocity' ? 'km/h' : ''}`);
    }
    if (menu.pitchLevel && p.pitches.length > 1 && rng.chance(0.12 * mul)) {
      const cands = p.pitches.filter((x) => x.type !== 'FF' && x.level < 7);
      if (cands.length) {
        const c = rng.pick(cands);
        c.level++;
        res.changes.push(`変化量アップ（${c.type} Lv${c.level}）`);
      }
    }
  }
  p.fatigue = clamp(p.fatigue + menu.fatigue, 0, 100);
  res.levelUps = gainXp(p, menu.xp);
  if (res.levelUps) res.changes.push(`レベルアップ！ Lv${p.level}`);
  if (!res.changes.length) res.changes.push('少し手応えがあった');
  return res;
}

// ---------- ability points ----------
export function upgradeCost(value: number, isVelocity = false): number {
  if (isVelocity) return Math.ceil(8 + Math.max(0, value - 130) * 0.9);
  return Math.ceil(4 + value / 7);
}

export function canUpgradeBat(p: Player, k: keyof BatRatings): boolean {
  return p.points >= upgradeCost(p.bat[k]) && p.bat[k] < 99;
}
export function upgradeBat(p: Player, k: keyof BatRatings): boolean {
  if (!canUpgradeBat(p, k)) return false;
  p.points -= upgradeCost(p.bat[k]);
  p.bat[k] = Math.min(99, Math.floor(p.bat[k]) + 1);
  return true;
}
export function upgradePit(p: Player, k: keyof PitchRatings): boolean {
  if (!p.pit) return false;
  const vel = k === 'velocity';
  const cost = upgradeCost(p.pit[k], vel);
  if (p.points < cost || p.pit[k] >= (vel ? 165 : 99)) return false;
  p.points -= cost;
  p.pit[k] = Math.floor(p.pit[k]) + 1;
  return true;
}
export function pitchLevelCost(level: number): number { return 25 + level * 15; }
export function upgradePitchLevel(p: Player, t: PitchType): boolean {
  const a = p.pitches.find((x) => x.type === t);
  if (a) {
    if (a.level >= 7 || p.points < pitchLevelCost(a.level)) return false;
    p.points -= pitchLevelCost(a.level);
    a.level++;
    return true;
  }
  // learn a new pitch
  if (p.pitches.length >= 6 || p.points < 60) return false;
  p.points -= 60;
  p.pitches.push({ type: t, level: 1 });
  return true;
}
export function buyAbility(p: Player, id: string): boolean {
  const a = ABILITY_MAP[id];
  if (!a || has(p, id)) return false;
  if (a.kind === 'pit' && !p.isPitcher) return false;
  if (a.kind === 'bat' && p.isPitcher) return false;
  if (p.level < a.minLevel || p.points < a.cost) return false;
  p.points -= a.cost;
  p.abilities.push(id);
  return true;
}

// ---------- game & season effects ----------
export function xpFromGame(bat?: BatStats, pit?: PitStats, win = false): number {
  let xp = 15 + (win ? 10 : 0);
  if (bat) xp += bat.H * 12 + bat.HR * 20 + bat.RBI * 8 + bat.BB * 5 + bat.SB * 6 + bat.R * 4;
  if (pit) xp += pit.OUTS * 2 + pit.SO * 4 + pit.W * 25 + pit.SV * 20 - pit.ER * 3;
  return Math.max(10, xp);
}

/** Daily recovery for players not playing */
export function dailyRecovery(p: Player, rng: Rng): void {
  const rec = p.isPitcher ? 18 : 25;
  p.fatigue = clamp(p.fatigue - rec * (has(p, 'quickRecover') ? 1.5 : 1), 0, 100);
  if (p.injuryDays && p.injuryDays > 0) p.injuryDays--;
  // condition random walk
  const r = rng.next();
  if (r < 0.12) p.condition = clamp(p.condition - 1, 1, 5);
  else if (r > 0.88) p.condition = clamp(p.condition + 1, 1, 5);
  else if (r < 0.3 && p.condition > 3) p.condition--;
  else if (r > 0.7 && p.condition < 3) p.condition++;
}

/** Aging step at the end of a season. Returns description of changes. */
export function ageOneYear(p: Player, rng: Rng): string[] {
  p.age++;
  const g = ageGrowth(p);
  const notes: string[] = [];
  const delta = g >= 1 ? rng.range(0.5, 2.5) * (p.potential / 60) : g >= 0.6 ? rng.range(-1, 1.2) : rng.range(-4, -0.5);
  const bump = (v: number, cap = 99) => clamp(v + delta * rng.range(0.4, 1.4), 1, cap);
  if (p.isPitcher && p.pit) {
    p.pit.velocity = Math.round(clamp(p.pit.velocity + delta * 0.6, 115, 165));
    p.pit.control = bump(p.pit.control);
    p.pit.stamina = bump(p.pit.stamina);
    p.pit.breaking = bump(p.pit.breaking);
  } else {
    p.bat.contact = bump(p.bat.contact);
    p.bat.power = bump(p.bat.power);
    p.bat.speed = clamp(p.bat.speed + (p.age > 29 ? rng.range(-3, 0) : delta * 0.5), 1, 99);
    p.bat.fielding = bump(p.bat.fielding);
    p.bat.arm = bump(p.bat.arm);
  }
  if (delta < -1) notes.push(`${p.name}（${p.age}歳）衰えが見え始めた`);
  if (delta > 2) notes.push(`${p.name}（${p.age}歳）が大きく成長`);
  return notes;
}

export function shouldRetire(p: Player, rng: Rng): boolean {
  if (p.isUserCreated) return p.age >= 42;
  const ovr = overall(p);
  if (p.age >= 40) return true;
  if (p.age >= 35) return rng.chance(0.25 + (60 - ovr) * 0.02);
  if (p.age >= 32 && ovr < 40) return rng.chance(0.3);
  return false;
}

/** 弾道を1段階上げるコスト */
export function trajCost(p: Player): number { return 40 + trajOf(p) * 30; }
export function upgradeTraj(p: Player): boolean {
  const t = trajOf(p);
  if (t >= 4 || p.points < trajCost(p)) return false;
  p.points -= trajCost(p);
  p.traj = t + 1;
  return true;
}
