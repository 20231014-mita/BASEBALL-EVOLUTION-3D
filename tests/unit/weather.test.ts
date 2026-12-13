import { describe, expect, test } from 'vitest';
import { simulateBattedBall } from '../../src/core/physics';
import { STADIUMS, horizDist } from '../../src/core/field';
import { envOf, rollConditions, windLabel, CALM } from '../../src/core/weather';
import { Rng } from '../../src/core/rng';
import { makeTeam, TEAM_TEMPLATES } from '../../src/core/generate';
import { createMatch } from '../../src/core/match';

const fly = (env = CALM) => {
  const r = 28 * Math.PI / 180;
  const v = 40;
  // big stadium so the ball stays in play and we can measure carry
  const st = { ...STADIUMS[0], lf: 300, lcf: 300, cf: 300, rcf: 300, rf: 300 };
  const f = simulateBattedBall({ x: 0, y: 1, z: 0 }, { x: 0, y: v * Math.sin(r), z: -v * Math.cos(r) }, { x: 200, y: 0, z: 0 }, st, 14, env);
  return horizDist(f.landing!);
};

describe('weather & wind', () => {
  test('tailwind carries a fly ball farther, headwind knocks it down', () => {
    const calm = fly();
    const tail = fly({ wind: { x: 0, z: -6 }, wet: false });
    const head = fly({ wind: { x: 0, z: 6 }, wet: false });
    expect(tail).toBeGreaterThan(calm + 3);
    expect(head).toBeLessThan(calm - 3);
  });
  test('crosswind pushes the ball sideways', () => {
    const r = 28 * Math.PI / 180;
    const f = simulateBattedBall({ x: 0, y: 1, z: 0 }, { x: 0, y: 40 * Math.sin(r), z: -40 * Math.cos(r) }, { x: 0, y: 0, z: 0 }, STADIUMS[2], 14, { wind: { x: 5, z: 0 }, wet: false });
    expect(f.landing!.x).toBeGreaterThan(2);
  });
  test('wet ground: a grounder rolls less', () => {
    const v = { x: 0, y: -2, z: -30 };
    const dry = simulateBattedBall({ x: 0, y: 1, z: 0 }, v, { x: 0, y: 0, z: 0 }, STADIUMS[0], 14, CALM);
    const wet = simulateBattedBall({ x: 0, y: 1, z: 0 }, v, { x: 0, y: 0, z: 0 }, STADIUMS[0], 14, { wind: { x: 0, z: 0 }, wet: true });
    const end = (f: typeof dry) => horizDist(f.samples[f.samples.length - 1]);
    expect(end(wet)).toBeLessThan(end(dry));
  });
  test('domes are always calm and dry; wind can be switched off', () => {
    expect(rollConditions(123, 3)).toEqual({ weather: 'clear', wind: { speed: 0, dir: 0 } });
    expect(envOf({ stadium: 3, weather: 'rain', wind: { speed: 8, dir: 0 } })).toEqual(CALM);
    expect(envOf({ stadium: 0, weather: 'clear', wind: { speed: 8, dir: 0 }, noWind: true }).wind).toEqual({ x: 0, z: 0 });
    const e = envOf({ stadium: 0, weather: 'rain', wind: { speed: 5, dir: 0 } });
    expect(e.wet).toBe(true);
    expect(e.wind.z).toBeCloseTo(-5); // dir 0 = blowing out to center field (-z)
    // corrupt values never reach the physics
    expect(envOf({ stadium: 0, weather: 'clear', wind: { speed: NaN, dir: 0 } }).wind).toEqual({ x: 0, z: 0 });
  });
  test('conditions are seeded (a resumed match keeps them) and labelled', () => {
    expect(rollConditions(42, 0)).toEqual(rollConditions(42, 0));
    const kinds = new Set(Array.from({ length: 200 }, (_, i) => rollConditions(i, 0).weather));
    expect([...kinds].sort()).toEqual(['clear', 'cloudy', 'rain']);
    expect(windLabel({ speed: 4, dir: 0 })).toBe('センター方向（追い風） 4.0m/s');
    expect(windLabel({ speed: 3, dir: Math.PI })).toContain('向かい風');
    expect(windLabel({ speed: 0.2, dir: 1 })).toBe('無風');
    expect(windLabel(undefined, true)).toBe('ドーム（無風）');
  });
  test('createMatch fills in weather and wind; explicit settings are kept', () => {
    const rng = new Rng(5);
    const a = makeTeam(rng, TEAM_TEMPLATES[0], 55, 0), b = makeTeam(rng, TEAM_TEMPLATES[1], 55, 0);
    const players = Object.fromEntries([...a.players, ...b.players].map((p) => [p.id, p]));
    const base = { innings: 9, dh: true, stadium: 0, time: 'day' as const, difficulty: 3 as const, extraLimit: 12, mode: 'exhibition' as const };
    const st = createMatch({ away: a.team, home: b.team, players, settings: base, awayControl: 'cpu', homeControl: 'cpu', seed: 9 });
    expect(st.settings.weather).toBeDefined();
    expect(st.settings.wind).toBeDefined();
    expect(st.rng).toBe(9);
    const st2 = createMatch({ away: a.team, home: b.team, players, settings: { ...base, weather: 'rain', wind: { speed: 1, dir: 0 } }, awayControl: 'cpu', homeControl: 'cpu', seed: 9 });
    expect(st2.settings.weather).toBe('rain');
    expect(st2.settings.wind).toEqual({ speed: 1, dir: 0 });
  });
});
