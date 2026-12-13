import { describe, expect, test } from 'vitest';
import { Rng } from '../../src/core/rng';
import { makeTeam, TEAM_TEMPLATES } from '../../src/core/generate';
import { createMatch, Match, type MatchSettings } from '../../src/core/match';
import { simulateMatch } from '../../src/core/engine';
import type { PlayOutcome } from '../../src/core/play';

function setup(settings: Partial<MatchSettings> = {}, seed = 1) {
  const rng = new Rng(seed);
  const a = makeTeam(rng, TEAM_TEMPLATES[0], 55, 0), b = makeTeam(rng, TEAM_TEMPLATES[1], 55, 0);
  const players = Object.fromEntries([...a.players, ...b.players].map((p) => [p.id, p]));
  const st = createMatch({ away: a.team, home: b.team, players, settings: { innings: 9, dh: true, stadium: 0, time: 'day', difficulty: 3, extraLimit: 12, mode: 'exhibition', ...settings }, awayControl: 'cpu', homeControl: 'cpu', seed });
  return new Match(st);
}
const out = (m: Match, n = 1): PlayOutcome => ({ timeline: { duration: 1, ball: [], actors: [], events: [] }, outs: n, runs: [], bases: [...m.s.bases], result: 'out', hitType: 'GB', rbi: 0, earned: true, description: 'ゴロ', caught: false, outPlayers: [m.batterId] });

describe('count & outs', () => {
  test('4 balls is a walk and forces runners', () => {
    const m = setup();
    const first = m.batterId;
    for (let i = 0; i < 4; i++) m.ball();
    expect(m.s.bases[0]).toBe(first);
    expect(m.s.balls).toBe(0);
    expect(m.batterId).not.toBe(first);
    const second = m.batterId;
    for (let i = 0; i < 4; i++) m.ball();
    expect(m.s.bases[0]).toBe(second);
    expect(m.s.bases[1]).toBe(first);
  });
  test('bases loaded walk scores a run', () => {
    const m = setup();
    for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) m.ball();
    expect(m.s.score.away).toBe(1);
    expect(m.s.bases.every(Boolean)).toBe(true);
    expect(m.validate()).toEqual([]);
  });
  test('three strikes is a strikeout; foul with 2 strikes keeps count', () => {
    const m = setup();
    m.strike('called'); m.strike('swinging');
    m.strike('foul'); m.strike('foul');
    expect(m.s.strikes).toBe(2);
    m.strike('swinging');
    expect(m.s.outs).toBe(1);
    expect(m.s.strikes).toBe(0);
  });
  test('two-strike bunt foul is a strikeout', () => {
    const m = setup();
    m.strike('called'); m.strike('called');
    const r = m.strike('buntfoul');
    expect(r).toBe('strikeout');
  });
  test('three outs switch sides and line score is tracked', () => {
    const m = setup();
    for (let i = 0; i < 3; i++) { m.applyPlay(out(m)); m.checkHalfEnd(); }
    expect(m.s.half).toBe('bottom');
    expect(m.s.outs).toBe(0);
    expect(m.s.bases).toEqual([null, null, null]);
    expect(m.s.home.line.length).toBe(1);
  });
  test('home team leading after top of last inning does not bat', () => {
    const m = setup({ innings: 1 });
    for (let i = 0; i < 3; i++) { m.applyPlay(out(m)); m.checkHalfEnd(); }
    m.s.score.home = 0;
    // bottom: score one -> walk-off
    m.s.bases = [null, null, m.batterId];
    m.scoreRuns([m.s.bases[2]!]);
    expect(m.checkHalfEnd()).toBe(true);
    expect(m.s.over).toBe(true);
    expect(m.s.winner).toBe('home');
  });
  test('extra innings end in a tie at the limit', () => {
    const m = setup({ innings: 1, extraLimit: 2 });
    for (let k = 0; k < 12; k++) { m.applyPlay(out(m)); m.checkHalfEnd(); }
    expect(m.s.over).toBe(true);
    expect(m.s.winner).toBe('tie');
  });
});

describe('substitutions', () => {
  test('pinch hitter for pitcher (no DH) forces pitcher change on defense', () => {
    const m = setup({ dh: false });
    // advance to the pitcher's slot
    const tg = m.off;
    const pSlot = tg.order.indexOf(tg.pitcherId);
    tg.idx = pSlot;
    const bench = tg.bench[0];
    m.pinchHit(bench);
    expect(m.batterId).toBe(bench);
    for (let i = 0; i < 3; i++) { m.applyPlay(out(m)); m.checkHalfEnd(); }
    // away now fielding? top ended -> bottom; away is defense
    expect(m.s.half).toBe('bottom');
    const def = m.def;
    expect(m.p(def.pitcherId).isPitcher).toBe(true);
    expect(def.order).toContain(def.pitcherId);
    expect(def.order).not.toContain(bench);
    expect(m.validate()).toEqual([]);
    expect(m.defense().length).toBe(9);
  });
  test('pitcher change with DH keeps order intact', () => {
    const m = setup({ dh: true });
    const before = [...m.def.order];
    const rel = m.bestReliever(m.def)!;
    m.changePitcher(rel);
    expect(m.def.pitcherId).toBe(rel);
    expect(m.def.order).toEqual(before);
    expect(m.defense().find((d) => d.pos === 'P')!.player.id).toBe(rel);
  });
});

describe('full game simulation', () => {
  test('games finish with consistent state', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const m0 = setup({ innings: [1, 3, 6, 9][seed % 4], dh: seed % 2 === 0 }, seed);
      const s = await simulateMatch(m0.s);
      const m = new Match(s);
      expect(s.over).toBe(true);
      const errs = m.validate().filter((e) => !e.startsWith('count'));
      expect(errs).toEqual([]);
      if (s.winner === 'home') expect(s.score.home).toBeGreaterThan(s.score.away);
      if (s.winner === 'away') expect(s.score.away).toBeGreaterThan(s.score.home);
      if (s.winner === 'tie') expect(s.score.away).toBe(s.score.home);
      // runs in box = runs on board
      for (const side of ['away', 'home'] as const) {
        const R = Object.values(s[side].bat).reduce((a, b) => a + b.R, 0);
        expect(R).toBe(s.score[side]);
        const allowed = Object.values(s[side === 'away' ? 'home' : 'away'].pit).reduce((a, b) => a + b.R, 0);
        expect(allowed).toBe(s.score[side]);
      }
      if (s.winner !== 'tie') expect(s.record.winP).toBeTruthy();
    }
  }, 60000);

  test('realistic offensive environment', async () => {
    let runs = 0, H = 0, AB = 0, HR = 0, PA = 0, SO = 0;
    const N = 30;
    for (let g = 0; g < N; g++) {
      const m0 = setup({}, 100 + g);
      const s = await simulateMatch(m0.s);
      runs += s.score.away + s.score.home;
      for (const side of ['away', 'home'] as const) for (const b of Object.values(s[side].bat)) { H += b.H; AB += b.AB; HR += b.HR; PA += b.PA; SO += b.SO; }
    }
    const rpg = runs / N / 2;
    expect(rpg).toBeGreaterThan(2);
    expect(rpg).toBeLessThan(6.5);
    expect(H / AB).toBeGreaterThan(0.2);
    expect(H / AB).toBeLessThan(0.31);
    expect(HR / N / 2).toBeGreaterThan(0.3);
    expect(SO / PA).toBeGreaterThan(0.1);
    expect(SO / PA).toBeLessThan(0.32);
  }, 120000);
});
