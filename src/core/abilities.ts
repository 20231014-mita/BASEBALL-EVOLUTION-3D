// 特殊能力 (special abilities). Each one is consumed by the engine in a concrete way.

export interface AbilityDef {
  id: string;
  name: string;
  desc: string;
  kind: 'bat' | 'pit' | 'any';
  cost: number; // 能力ポイント
  minLevel: number;
}

export const ABILITIES: AbilityDef[] = [
  { id: 'avgHitter', name: 'アベレージヒッター', desc: 'ミートカーソルの芯が広がる', kind: 'bat', cost: 60, minLevel: 3 },
  { id: 'powerHitter', name: 'パワーヒッター', desc: '芯で捉えた打球が上がりやすく飛距離が伸びる', kind: 'bat', cost: 70, minLevel: 5 },
  { id: 'clutchHitter', name: 'チャンス◎', desc: '得点圏で打撃能力が上がる', kind: 'bat', cost: 40, minLevel: 2 },
  { id: 'sprayHitter', name: '広角打法', desc: '流し打ちでも打球が強い', kind: 'bat', cost: 40, minLevel: 3 },
  { id: 'pullHitter', name: 'プルヒッター', desc: '引っ張り方向の打球速度が上がる', kind: 'bat', cost: 40, minLevel: 3 },
  { id: 'grit', name: '粘り打ち', desc: '追い込まれてもファウルで粘りやすい', kind: 'bat', cost: 30, minLevel: 2 },
  { id: 'firstPitch', name: '初球◎', desc: '初球の打撃能力が上がる', kind: 'bat', cost: 25, minLevel: 1 },
  { id: 'basestealer', name: '盗塁◎', desc: '盗塁のスタートが良くなる', kind: 'bat', cost: 35, minLevel: 2 },
  { id: 'baserunning', name: '走塁◎', desc: 'ベースランニングが速くなる', kind: 'bat', cost: 30, minLevel: 2 },
  { id: 'laserArm', name: 'レーザービーム', desc: '送球が速く正確になる', kind: 'bat', cost: 40, minLevel: 4 },
  { id: 'goldGlove', name: '守備職人', desc: '守備範囲が広がり失策が減る', kind: 'any', cost: 45, minLevel: 4 },
  { id: 'catcherLead', name: 'キャッチャー◎', desc: '捕手時、投手の制球が安定する', kind: 'bat', cost: 35, minLevel: 3 },
  { id: 'kire', name: 'キレ◎', desc: '変化球の変化が鋭くなり打者が捉えにくい', kind: 'pit', cost: 45, minLevel: 3 },
  { id: 'nobi', name: 'ノビ◎', desc: 'ストレートが伸びて空振りを奪いやすい', kind: 'pit', cost: 45, minLevel: 3 },
  { id: 'heavyBall', name: '重い球', desc: '打球の速度が落ちる', kind: 'pit', cost: 40, minLevel: 4 },
  { id: 'pinchMaster', name: '対ピンチ◎', desc: '得点圏に走者がいると制球と球威が上がる', kind: 'pit', cost: 35, minLevel: 2 },
  { id: 'lowBall', name: '低め◎', desc: '低めへの制球が安定する', kind: 'pit', cost: 30, minLevel: 2 },
  { id: 'quickRecover', name: '回復◎', desc: '疲労の回復が早い', kind: 'any', cost: 30, minLevel: 1 },
  { id: 'workhorse', name: '尻上がり', desc: '球数が増えても球威が落ちにくい', kind: 'pit', cost: 35, minLevel: 3 },
  { id: 'vsLeftKiller', name: '対左打者◎', desc: '左打者に対して能力が上がる', kind: 'pit', cost: 30, minLevel: 2 },
];

export const ABILITY_MAP: Record<string, AbilityDef> = Object.fromEntries(ABILITIES.map((a) => [a.id, a]));

export function has(p: { abilities: string[] }, id: string): boolean {
  return p.abilities.includes(id);
}
