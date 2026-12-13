import { Rng, clamp, uid } from './rng';
import {
  ALL_PITCHES, type Appearance, type FieldPos, type GrowthType, type Hand, type LineupSlot, type PitchArsenal,
  type PitchType, type Player, type Position, type Team, emptyBat, emptyPit,
} from './types';
import { ABILITIES } from './abilities';

const SURNAMES = [
  '青木', '赤井', '浅野', '天野', '新井', '石川', '伊東', '今村', '上田', '内海', '大石', '大河', '岡本', '小川', '奥田',
  '片山', '加藤', '金子', '川島', '神田', '木村', '北原', '工藤', '久保', '黒田', '小林', '近藤', '斎藤', '酒井', '坂本',
  '佐々木', '柴田', '島田', '清水', '杉山', '鈴木', '高木', '高橋', '武田', '田中', '谷口', '千葉', '土屋', '寺田', '中島',
  '中村', '永井', '西川', '西村', '野口', '橋本', '長谷川', '服部', '浜田', '原田', '平野', '広瀬', '福田', '藤井', '藤原',
  '星野', '堀', '前田', '松井', '松本', '丸山', '三浦', '水野', '宮本', '村上', '森', '安田', '山口', '山崎', '山下',
  '山本', '横山', '吉田', '若林', '渡辺', '和田', '本田', '桜井', '矢野', '菅原', '岩田', '秋山', '北村', '南', '東',
];
const GIVEN = [
  '翔太', '大輝', '拓海', '颯太', '陸', '蓮', '悠真', '湊', '大和', '海斗', '健太', '翼', '隼人', '亮', '直樹', '誠',
  '達也', '和也', '慎吾', '勇気', '光', '響', '樹', '輝', '剛', '昇', '駿', '航', '優斗', '陽斗', '蒼', '晴', '奏太',
  '雄大', '康介', '将太', '圭', '聡', '悟', '仁', '一真', '晃', '純', '修', '大地', '空', '凌', '勝', '豪', '龍之介',
];

export function randomName(rng: Rng): string {
  return `${rng.pick(SURNAMES)} ${rng.pick(GIVEN)}`;
}

function rating(rng: Rng, mean: number, sd = 12): number {
  return Math.round(clamp(rng.normal(mean, sd), 15, 99));
}

function randomAppearance(rng: Rng): Appearance {
  return {
    skin: rng.int(0, 3),
    hair: rng.int(0, 4),
    height: Math.round(clamp(rng.normal(180, 6), 165, 198)),
    build: clamp(rng.normal(1, 0.07), 0.86, 1.2),
    beard: rng.chance(0.2),
  };
}

const PITCH_POOL: PitchType[] = ['SL', 'CU', 'FK', 'CH', 'TS', 'CT', 'SI', 'SP'];

export function makePlayer(
  rng: Rng,
  opts: { pos: Position; isPitcher?: boolean; role?: 'SP' | 'RP' | 'CL'; quality?: number; age?: number; name?: string },
): Player {
  const q = opts.quality ?? 55;
  const isPitcher = !!opts.isPitcher;
  const age = opts.age ?? rng.int(20, 35);
  const throws: Hand = rng.chance(isPitcher ? 0.3 : 0.2) ? 'L' : 'R';
  const batsR = rng.next();
  const bats: Hand | 'S' = isPitcher ? throws : batsR < 0.08 ? 'S' : batsR < 0.38 ? 'L' : 'R';
  const posBias = (p: Position) => {
    switch (p) {
      case 'C': return { fielding: 6, arm: 6, speed: -10, power: 0 };
      case 'SS': return { fielding: 12, arm: 8, speed: 8, power: -8 };
      case '2B': return { fielding: 8, arm: 0, speed: 6, power: -6 };
      case 'CF': return { fielding: 8, arm: 4, speed: 14, power: -4 };
      case '3B': return { fielding: 2, arm: 8, speed: -2, power: 6 };
      case '1B': return { fielding: -6, arm: -8, speed: -8, power: 12 };
      case 'DH': return { fielding: -15, arm: -10, speed: -8, power: 16 };
      case 'LF': case 'RF': return { fielding: 0, arm: p === 'RF' ? 8 : 0, speed: 2, power: 6 };
      default: return { fielding: 0, arm: 0, speed: 0, power: 0 };
    }
  };
  const b = posBias(opts.pos);
  const batMean = isPitcher ? 22 : q;
  const player: Player = {
    id: uid('p'),
    name: opts.name ?? randomName(rng),
    number: 0,
    age,
    bats,
    throws,
    pos: opts.pos,
    subPos: [],
    isPitcher,
    role: opts.role,
    bat: {
      contact: rating(rng, batMean),
      power: rating(rng, batMean + b.power),
      speed: rating(rng, (isPitcher ? 40 : q) + b.speed),
      arm: rating(rng, (isPitcher ? 60 : q) + b.arm),
      fielding: rating(rng, (isPitcher ? 45 : q) + b.fielding),
      catching: rating(rng, (isPitcher ? 45 : q) + b.fielding / 2),
      eye: rating(rng, batMean),
      mental: rating(rng, 50, 15),
      vsLeft: rating(rng, 50, 15),
      clutch: rating(rng, 50, 15),
    },
    pitches: [],
    level: 1,
    xp: 0,
    points: 0,
    potential: rating(rng, 55, 18),
    growth: rng.pick<GrowthType>(['early', 'normal', 'normal', 'late']),
    condition: 3,
    fatigue: 0,
    abilities: [],
    appearance: randomAppearance(rng),
    season: { bat: emptyBat(), pit: emptyPit() },
    career: { bat: emptyBat(), pit: emptyPit() },
    history: [],
    titles: [],
  };
  player.traj = isPitcher ? 1 : Math.max(1, Math.min(4, Math.round(0.3 + player.bat.power / 24 + rng.normal(0, 0.45))));
  if (isPitcher) {
    const starter = opts.role === 'SP';
    player.pit = {
      velocity: Math.round(clamp(rng.normal(138 + (q - 50) * 0.35, 5), 125, 162)),
      control: rating(rng, q),
      stamina: rating(rng, starter ? q + 12 : q - 15),
      breaking: rating(rng, q),
      kRate: rating(rng, q),
      mental: rating(rng, 50, 15),
      fielding: rating(rng, 45),
    };
    const n = starter ? rng.int(3, 4) : rng.int(2, 3);
    const pool = rng.shuffle([...PITCH_POOL]);
    if (rng.chance(0.03)) pool.unshift('KN');
    player.pitches = [{ type: 'FF', level: 0 }];
    for (let i = 0; i < n; i++) {
      player.pitches.push({ type: pool[i], level: clamp(Math.round(rng.normal(3 + (q - 50) / 20, 1.2)), 1, 7) });
    }
  } else {
    const all: FieldPos[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
    const sub = all.filter((p) => p !== opts.pos && rng.chance(0.18));
    player.subPos = sub.slice(0, 2);
  }
  // A couple of starting abilities for good players
  const pool = ABILITIES.filter((a) => a.kind === (isPitcher ? 'pit' : 'bat') || a.kind === 'any');
  const nAb = q > 65 ? rng.int(1, 3) : q > 50 ? rng.int(0, 2) : rng.int(0, 1);
  for (let i = 0; i < nAb; i++) {
    const a = rng.pick(pool);
    if (!player.abilities.includes(a.id)) player.abilities.push(a.id);
  }
  // level roughly reflects experience
  player.level = clamp(Math.round((age - 18) * 1.2 + (q - 50) / 6), 1, 30);
  return player;
}

export function pitchArsenalSummary(p: Player): PitchArsenal[] {
  return p.pitches;
}

export interface TeamTemplate {
  city: string;
  name: string;
  short: string;
  primary: string;
  secondary: string;
  accent: string;
  logoText: string;
  shape: Team['logo']['shape'];
}

export const TEAM_TEMPLATES: TeamTemplate[] = [
  { city: '港北', name: 'ブレイズ', short: '港北', primary: '#f4f4f4', secondary: '#c8102e', accent: '#c8102e', logoText: 'KB', shape: 'circle' },
  { city: '北嶺', name: 'ウルヴズ', short: '北嶺', primary: '#1d2a4d', secondary: '#9aa5b8', accent: '#e6e9ef', logoText: 'HW', shape: 'shield' },
  { city: '青海', name: 'ストーム', short: '青海', primary: '#f2f6fb', secondary: '#1565c0', accent: '#0d47a1', logoText: 'AS', shape: 'hex' },
  { city: '白鷺', name: 'フェニックス', short: '白鷺', primary: '#232323', secondary: '#f57c00', accent: '#ffb74d', logoText: 'SP', shape: 'star' },
  { city: '紅葉台', name: 'ナイツ', short: '紅葉', primary: '#f5f2fa', secondary: '#5e35b1', accent: '#4527a0', logoText: 'MK', shape: 'diamond' },
  { city: '桜坂', name: 'コメッツ', short: '桜坂', primary: '#0f3b3a', secondary: '#26a69a', accent: '#ffd54f', logoText: 'SC', shape: 'circle' },
];

export function makeTeam(rng: Rng, tpl: TeamTemplate, quality: number, stadium: number): { team: Team; players: Player[] } {
  const players: Player[] = [];
  const add = (p: Player) => players.push(p);
  // pitchers
  for (let i = 0; i < 5; i++) add(makePlayer(rng, { pos: 'P', isPitcher: true, role: 'SP', quality: quality + rng.int(-6, 6) }));
  for (let i = 0; i < 6; i++) add(makePlayer(rng, { pos: 'P', isPitcher: true, role: 'RP', quality: quality - 4 + rng.int(-6, 6) }));
  add(makePlayer(rng, { pos: 'P', isPitcher: true, role: 'CL', quality: quality + 6 }));
  // fielders
  const starters: Position[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
  for (const pos of starters) add(makePlayer(rng, { pos, quality: quality + rng.int(-5, 8) }));
  const bench: Position[] = ['C', 'SS', 'CF', '1B'];
  for (const pos of bench) add(makePlayer(rng, { pos, quality: quality - 8 + rng.int(-5, 5) }));
  // numbers
  const used = new Set<number>();
  for (const p of players) {
    let n = p.isPitcher ? rng.int(11, 70) : rng.int(0, 66);
    while (used.has(n)) n = (n + 1) % 100;
    used.add(n);
    p.number = n;
  }
  const team: Team = {
    id: uid('t'),
    city: tpl.city,
    name: tpl.name,
    short: tpl.short,
    colors: { primary: tpl.primary, secondary: tpl.secondary, accent: tpl.accent },
    logo: { shape: tpl.shape, text: tpl.logoText, bg: tpl.secondary, fg: '#ffffff' },
    roster: players.map((p) => p.id),
    lineup: [],
    lineupNoDH: [],
    rotation: [],
    bullpen: [],
    rotationIndex: 0,
    stadium,
  };
  const map = Object.fromEntries(players.map((p) => [p.id, p]));
  autoLineup(team, map);
  return { team, players };
}

/** Score a batter for lineup construction. */
export function batterValue(p: Player): number {
  return p.bat.contact * 1.1 + p.bat.power * 1.0 + p.bat.eye * 0.4 + p.bat.speed * 0.3;
}

export function defenseValue(p: Player, pos: FieldPos): number {
  if (p.isPitcher) return pos === 'P' ? 100 : -100;
  let base = p.bat.fielding + p.bat.catching * 0.5 + p.bat.arm * 0.4;
  if (p.pos === pos) base += 30;
  else if (p.subPos.includes(pos)) base += 10;
  else if (pos === '1B' || pos === 'LF' || pos === 'RF') base -= 10;
  else if (pos === 'C' || pos === 'SS') base -= 50;
  else base -= 25;
  return base;
}

/** Build a sensible lineup, rotation and bullpen from a roster. */
export function autoLineup(team: Team, players: Record<string, Player>): void {
  const roster = team.roster.map((id) => players[id]).filter((p) => p && !p.retired && !(p.injuryDays && p.injuryDays > 0));
  const pitchers = roster.filter((p) => p.isPitcher);
  const hitters = roster.filter((p) => !p.isPitcher);
  const spScore = (p: Player) => (p.pit!.stamina * 0.8 + p.pit!.control + p.pit!.breaking + (p.pit!.velocity - 120) * 1.5);
  const sorted = [...pitchers].sort((a, b) => spScore(b) - spScore(a));
  const sps = sorted.filter((p) => p.role === 'SP');
  const rotation = [...sps, ...sorted.filter((p) => p.role !== 'SP')].slice(0, 5);
  team.rotation = rotation.map((p) => p.id);
  const bull = pitchers.filter((p) => !team.rotation.includes(p.id));
  const closer = bull.find((p) => p.role === 'CL') ?? bull[bull.length - 1];
  team.bullpen = [...bull.filter((p) => p !== closer).map((p) => p.id), ...(closer ? [closer.id] : [])];
  if (team.rotationIndex >= team.rotation.length) team.rotationIndex = 0;

  // Assign field positions greedily by scarcity
  const order: FieldPos[] = ['C', 'SS', 'CF', '2B', '3B', 'RF', 'LF', '1B'];
  const assigned: Record<string, FieldPos> = {};
  const usedIds = new Set<string>();
  for (const pos of order) {
    let best: Player | undefined;
    let bestScore = -Infinity;
    for (const h of hitters) {
      if (usedIds.has(h.id)) continue;
      const s = defenseValue(h, pos) * 0.6 + batterValue(h) * 0.4;
      if (s > bestScore) { bestScore = s; best = h; }
    }
    if (best) { usedIds.add(best.id); assigned[best.id] = pos; }
  }
  const remaining = hitters.filter((h) => !usedIds.has(h.id)).sort((a, b) => batterValue(b) - batterValue(a));
  const dh = remaining[0];
  const nine = hitters.filter((h) => usedIds.has(h.id));
  const dhNine: { p: Player; pos: Position }[] = nine.map((p) => ({ p, pos: assigned[p.id] }));
  if (dh) dhNine.push({ p: dh, pos: 'DH' });
  team.lineup = battingOrder(dhNine).map((s) => ({ playerId: s.p.id, pos: s.pos }));
  const starter = players[team.rotation[team.rotationIndex]] ?? pitchers[0];
  const noDh: { p: Player; pos: Position }[] = nine.map((p) => ({ p, pos: assigned[p.id] }));
  if (starter) noDh.push({ p: starter, pos: 'P' });
  team.lineupNoDH = battingOrder(noDh).map((s) => ({ playerId: s.p.id, pos: s.pos }));
}

function battingOrder(slots: { p: Player; pos: Position }[]): { p: Player; pos: Position }[] {
  const rest = [...slots];
  const take = (score: (p: Player) => number) => {
    let bi = 0;
    for (let i = 1; i < rest.length; i++) if (score(rest[i].p) > score(rest[bi].p)) bi = i;
    return rest.splice(bi, 1)[0];
  };
  const out: { p: Player; pos: Position }[] = new Array(slots.length);
  if (rest.length < 9) return slots;
  out[3] = take((p) => p.bat.power * 1.3 + p.bat.contact); // 4番
  out[2] = take((p) => p.bat.contact * 1.2 + p.bat.power); // 3番
  out[0] = take((p) => p.bat.speed * 1.2 + p.bat.contact + p.bat.eye * 0.8); // 1番
  out[4] = take((p) => p.bat.power + p.bat.contact * 0.8); // 5番
  out[1] = take((p) => p.bat.contact + p.bat.speed * 0.5 + p.bat.eye * 0.5); // 2番
  for (let i = 5; i < 9; i++) out[i] = take((p) => batterValue(p) + (p.isPitcher ? -999 : 0));
  return out;
}

export function lineupFor(team: Team, dh: boolean): LineupSlot[] {
  return dh ? team.lineup : team.lineupNoDH;
}

export function randomPitchType(rng: Rng): PitchType {
  return rng.pick(ALL_PITCHES.filter((p) => p !== 'FF'));
}
