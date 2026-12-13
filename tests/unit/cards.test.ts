import { describe, expect, test } from 'vitest';
import { batGeom, batHit } from '../../src/core/batting';
import { makePlayer } from '../../src/core/generate';
import { Rng } from '../../src/core/rng';
import { trajOf } from '../../src/core/types';
import { trajCost, upgradeTraj } from '../../src/core/development';
import { pitchDir, pitcherAptitude, teamRank } from '../../src/ui/cards';

describe('bat-shaped meet cursor', () => {
  const g = batGeom(60, 'meet', false, 'R');
  test('bat extends toward the batter (RHB on -x) and the handle is longer than the tip', () => {
    expect(g.ux).toBeLessThan(0);
    expect(g.handle).toBeGreaterThan(g.tip);
  });
  test('sweet spot = full quality, handle side = jammed, beyond the tip = miss', () => {
    const c = { x: 0, y: 0.8 };
    const sweet = batHit(g, c, c);
    expect(sweet.d).toBe(0);
    expect(sweet.jam).toBe(0);
    const nearHandle = batHit(g, c, { x: c.x + g.ux * g.handle * 0.9, y: c.y + g.uy * g.handle * 0.9 });
    expect(nearHandle.d).toBeLessThan(0.05);
    expect(nearHandle.jam).toBeGreaterThan(0.8);
    const pastTip = batHit(g, c, { x: c.x - g.ux * (g.tip + g.R * 2), y: c.y - g.uy * (g.tip + g.R * 2) });
    expect(pastTip.outside || pastTip.d > 1).toBe(true);
  });
  test('LHB bat points the other way; bunt is level', () => {
    expect(batGeom(60, 'meet', false, 'L').ux).toBeGreaterThan(0);
    expect(batGeom(60, 'bunt', false, 'R').uy).toBe(0);
  });
});

describe('弾道', () => {
  test('generated hitters get 1-4 and it can be upgraded with points up to 4', () => {
    const rng = new Rng(3);
    const p = makePlayer(rng, { pos: 'LF', quality: 50 });
    expect(p.traj).toBeGreaterThanOrEqual(1);
    expect(p.traj).toBeLessThanOrEqual(4);
    p.traj = 3;
    p.points = 0;
    expect(upgradeTraj(p)).toBe(false);
    p.points = trajCost(p) + 1;
    expect(upgradeTraj(p)).toBe(true);
    expect(trajOf(p)).toBe(4);
    p.points = 999;
    expect(upgradeTraj(p)).toBe(false);
  });
  test('older saves without traj derive it from power', () => {
    const p = makePlayer(new Rng(4), { pos: '1B', quality: 50 });
    delete p.traj;
    p.bat.power = 85;
    expect(trajOf(p)).toBe(4);
    p.bat.power = 20;
    expect(trajOf(p)).toBe(1);
  });
});

describe('card helpers', () => {
  test('pitch diagram directions (catcher view): fastball up, RHP slider to the right, sinker to the left, fork down', () => {
    expect(pitchDir('FF', 'R')).toEqual({ x: 0, y: 1 });
    expect(pitchDir('SL', 'R').x).toBeGreaterThan(0.5);
    expect(pitchDir('SL', 'L').x).toBeLessThan(-0.5);
    expect(pitchDir('SI', 'R').x).toBeLessThan(0);
    expect(pitchDir('FK', 'R').y).toBeLessThan(-0.9);
  });
  test('pitcher aptitude follows stamina for starters', () => {
    const p = makePlayer(new Rng(5), { pos: 'P', isPitcher: true, role: 'SP', quality: 55 });
    p.pit!.stamina = 95;
    const a = pitcherAptitude(p);
    p.pit!.stamina = 20;
    expect(pitcherAptitude(p).starter).toBeLessThan(a.starter);
  });
  test('team rank', () => {
    expect(teamRank([80, 78])).toBe('SS');
    expect(teamRank([70])).toBe('S');
    expect(teamRank([55])).toBe('B');
    expect(teamRank([45])).toBe('C');
  });
});
