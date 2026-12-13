// 選手育成モード: build an original player over 3 years of weekly turns.
import { TRAINING_MENUS, applyTraining, gainXp } from './development';
import { makePlayer } from './generate';
import { Rng, clamp, uid } from './rng';
import type { Appearance, Hand, Player, Position } from './types';

export interface TrainingSession {
  id: string;
  player: Player;
  turn: number;
  maxTurns: number;
  log: { turn: number; text: string }[];
  trust: number; // 監督の評価 0-100
  gamesPlayed: number;
  finished: boolean;
  registered?: boolean;
  seed: number;
}

export function createTrainingPlayer(opts: {
  name: string; pos: Position; bats: Hand | 'S'; throws: Hand; appearance: Appearance; growth: Player['growth']; number: number;
}, rng: Rng): Player {
  const isPitcher = opts.pos === 'P';
  const p = makePlayer(rng, { pos: opts.pos, isPitcher, role: isPitcher ? 'SP' : undefined, quality: 34, age: 18, name: opts.name });
  p.bats = opts.bats;
  p.throws = opts.throws;
  p.appearance = opts.appearance;
  p.growth = opts.growth;
  p.number = opts.number;
  p.potential = 80;
  p.abilities = [];
  p.level = 1;
  p.isUserCreated = true;
  p.points = 30;
  if (isPitcher) {
    p.pitches = [{ type: 'FF', level: 0 }, { type: 'SL', level: 1 }];
    p.pit!.velocity = 130;
  }
  return p;
}

export function createSession(player: Player): TrainingSession {
  return { id: uid('tr'), player, turn: 0, maxTurns: 36, log: [], trust: 30, gamesPlayed: 0, finished: false, seed: Math.floor(Math.random() * 1e9) };
}

export function turnLabel(turn: number): string {
  const year = Math.floor(turn / 12) + 1;
  const month = ((turn % 12) + 4 - 1) % 12 + 1;
  return `${year}年目 ${month}月`;
}

const EVENTS: { text: string; apply: (p: Player, rng: Rng) => string }[] = [
  { text: '先輩から打撃のコツを教わった', apply: (p) => { p.bat.contact = clamp(p.bat.contact + 2, 1, 99); return 'ミート +2'; } },
  { text: '特訓で遅くまで走り込んだ', apply: (p) => { p.bat.speed = clamp(p.bat.speed + 2, 1, 99); p.fatigue = clamp(p.fatigue + 15, 0, 100); return '走力 +2 / 疲労増加'; } },
  { text: 'コーチに褒められて自信がついた', apply: (p) => { p.condition = clamp(p.condition + 1, 1, 5); p.bat.mental = clamp(p.bat.mental + 2, 1, 99); return '調子アップ / 精神力 +2'; } },
  { text: '寝不足で体が重い……', apply: (p) => { p.condition = clamp(p.condition - 1, 1, 5); return '調子ダウン'; } },
  { text: '筋トレの成果が出てきた', apply: (p) => { p.bat.power = clamp(p.bat.power + 2, 1, 99); if (p.pit) p.pit.velocity = Math.min(165, p.pit.velocity + 1); return 'パワー +2'; } },
  { text: 'ビデオで自分のフォームを研究した', apply: (p, rng) => { gainXp(p, 40); return rng.chance(0.5) ? '経験値 +40' : '経験値 +40（新たな発見）'; } },
];

export interface TurnResult { lines: string[]; event?: string }

export function doTurn(s: TrainingSession, action: string, rng: Rng): TurnResult {
  const p = s.player;
  const lines: string[] = [];
  if (s.finished) return { lines: ['育成は終了しています'] };
  if (p.injuryDays && p.injuryDays > 0 && action !== 'rest' && action !== 'hospital') {
    return { lines: ['ケガをしているため練習できない。休養か通院を選ぼう'] };
  }
  if (action === 'hospital') {
    p.injuryDays = Math.max(0, (p.injuryDays ?? 0) - 7);
    p.fatigue = clamp(p.fatigue - 20, 0, 100);
    lines.push('病院で治療を受けた');
  } else if (action === 'game') {
    // practice game: simplified performance rolls driven by ratings and condition
    const perf = (p.isPitcher ? (p.pit!.control + p.pit!.breaking + (p.pit!.velocity - 110)) / 3 : (p.bat.contact + p.bat.power + p.bat.eye) / 3) + (p.condition - 3) * 6 + rng.normal(0, 15);
    const good = perf > 50;
    const xp = good ? 90 : 50;
    gainXp(p, xp);
    s.gamesPlayed++;
    s.trust = clamp(s.trust + (good ? 8 : 2), 0, 100);
    p.fatigue = clamp(p.fatigue + 20, 0, 100);
    if (p.isPitcher) lines.push(good ? '練習試合で好投！ 監督の評価が上がった' : '練習試合で打ち込まれた…… 経験を積んだ');
    else lines.push(good ? '練習試合で猛打賞！ 監督の評価が上がった' : '練習試合はノーヒット…… 経験を積んだ');
    lines.push(`経験値 +${xp}`);
  } else {
    const r = applyTraining(p, action, rng, 1.6);
    const menu = TRAINING_MENUS.find((m) => m.id === action);
    lines.push(`${menu?.name ?? action}：${r.changes.join('、')}`);
    if (action !== 'rest') s.trust = clamp(s.trust + 1, 0, 100);
  }
  if (p.injuryDays && p.injuryDays > 0 && action !== 'hospital') p.injuryDays = Math.max(0, p.injuryDays - 7);
  // natural recovery
  p.fatigue = clamp(p.fatigue - 8, 0, 100);
  let event: string | undefined;
  if (rng.chance(0.22)) {
    const e = rng.pick(EVENTS);
    event = `${e.text}（${e.apply(p, rng)}）`;
  }
  s.turn++;
  // age up every 12 turns
  if (s.turn % 12 === 0) p.age++;
  if (s.turn >= s.maxTurns) {
    s.finished = true;
    lines.push('3年間の育成が終了！ 選手をチームに登録できます');
  }
  for (const l of lines) s.log.push({ turn: s.turn, text: l });
  if (event) s.log.push({ turn: s.turn, text: `★ ${event}` });
  if (s.log.length > 200) s.log.splice(0, s.log.length - 200);
  return { lines, event };
}
