import { describe, expect, test } from 'vitest';
import { Rng } from '../../src/core/rng';
import { makeTeam, TEAM_TEMPLATES } from '../../src/core/generate';
import { createMatch, Match } from '../../src/core/match';
import { simulateMatch } from '../../src/core/engine';
import { ACHIEVEMENTS, matchAchievements, recordAchievements, unlock } from '../../src/core/achievements';
import { accumulate, advice, cellOf, emptyAnalysis, isZoneCell, sanitizeAnalysis, summarize, GRID } from '../../src/core/analysis';
import { createLeague } from '../../src/core/season';
import { emptyRecords, type SaveData } from '../../src/save/db';
import { sanitizeSave } from '../../src/save/validate';
import { achievementsOf, analysisOf, checkRecordAchievements, recordResult, titleOf } from '../../src/ui/flow';

async function finished(seed: number) {
  const rng = new Rng(seed);
  const a = makeTeam(rng, TEAM_TEMPLATES[0], 60, 0), b = makeTeam(rng, TEAM_TEMPLATES[1], 50, 0);
  const players = Object.fromEntries([...a.players, ...b.players].map((p) => [p.id, p]));
  const st = createMatch({ away: a.team, home: b.team, players, settings: { innings: 9, dh: true, stadium: 0, time: 'day', difficulty: 3, extraLimit: 12, mode: 'exhibition' }, awayControl: 'cpu', homeControl: 'cpu', seed });
  return simulateMatch(st);
}
function save(): SaveData {
  const league = createLeague({ userTemplate: 2, gamesPerTeam: 10, innings: 9, dh: true, difficulty: 3, control: 'play', seed: 11 });
  return { version: 3, slot: 0, createdAt: 1, updatedAt: 1, playSeconds: 0, league, records: emptyRecords() } as SaveData;
}

describe('achievements', () => {
  test('match facts are derived from the final state', async () => {
    const s = await finished(3);
    const winner = s.winner === 'tie' ? 'away' : s.winner!;
    const loser = winner === 'away' ? 'home' : 'away';
    const got = matchAchievements({ s, userSide: winner });
    // consistent with the box score
    expect(got.includes('shutout')).toBe(s.winner === winner && s.score[loser] === 0);
    expect(got.includes('hr3')).toBe(Object.values(s[winner].bat).reduce((t, b) => t + b.HR, 0) >= 3);
    expect(matchAchievements({ s, userSide: null })).toEqual([]); // watched CPU games never count
  });
  test('shutout / walk-off / big win / cycle detection on a constructed result', async () => {
    const s = await finished(5);
    const m = new Match(s);
    s.winner = 'home'; s.walkoff = true; s.score = { away: 0, home: 12 }; s.inning = 10;
    const id = Object.keys(s.home.bat)[0];
    Object.assign(s.home.bat[id], { H: 4, D: 1, T: 1, HR: 1 });
    const got = matchAchievements({ s, userSide: 'home' });
    for (const k of ['shutout', 'walkoff', 'extra_win', 'big_win', 'cycle']) expect(got).toContain(k);
    void m;
  });
  test('record achievements and unlock are idempotent', () => {
    expect(recordAchievements({ wins: 10, totalGames: 100, derbyBestHR: 12 }).sort()).toEqual(['derby10', 'first_win', 'games_100', 'wins_10'].sort());
    const un: Record<string, number> = {};
    expect(unlock(un, ['first_win', 'nope'], 5).map((a) => a.id)).toEqual(['first_win']);
    expect(unlock(un, ['first_win'], 6)).toEqual([]);
    expect(un).toEqual({ first_win: 5 });
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
  });
  test('recordResult stores unlocks + analysis in ext; title must be unlocked; corrupt ext is repaired', async () => {
    const d = save();
    const s = await finished(7);
    const side = s.winner === 'tie' ? 'away' : s.winner!;
    s.humanSwingLog = [{ x: 0, y: 0.8, swung: true, inZone: true }, { x: 0.6, y: 0.3, swung: false, inZone: false }];
    const fresh = recordResult(d, s, 'テスト', side);
    expect(fresh.map((a) => a.id)).toContain('first_win');
    expect(achievementsOf(d).first_win).toBeGreaterThan(0);
    expect(analysisOf(d).games).toBe(1);
    expect(analysisOf(d).bat.seen.reduce((a, b) => a + b, 0)).toBe(2);
    d.ext = { ...d.ext, title: 'wins_50' }; // not unlocked
    expect(titleOf(d)).toBeNull();
    d.ext = { ...d.ext, title: 'first_win' };
    expect(titleOf(d)).toBe('ルーキー監督');
    d.records.derbyBestHR = 11;
    expect(checkRecordAchievements(d).map((a) => a.id)).toEqual(['derby10']);
    // hostile ext content
    d.ext = { achievements: { first_win: 'x', evil: 1, wins_10: -3 }, analysis: { games: -1, bat: { seen: [1, 2] } } };
    expect(achievementsOf(d)).toEqual({});
    expect(analysisOf(d)).toEqual(emptyAnalysis());
    const bad = JSON.parse(JSON.stringify(save()));
    bad.ext = 'oops';
    const r = sanitizeSave(bad, 3, 3);
    expect((r.data as SaveData | undefined)?.ext).toEqual({});
  });
});

describe('analysis', () => {
  test('grid cells map the strike zone to the inner 3x3', () => {
    expect(isZoneCell(cellOf({ x: 0, y: 0.75 }))).toBe(true);
    expect(cellOf({ x: 0, y: 0.75 })).toBe(2 * GRID + 2);
    expect(isZoneCell(cellOf({ x: 0.5, y: 0.75 }))).toBe(false);
    expect(isZoneCell(cellOf({ x: 0, y: 1.4 }))).toBe(false);
    expect(Math.floor(cellOf({ x: 0, y: 1.4 }) / GRID)).toBe(0); // high = top row
  });
  test('summary and advice follow the thresholds', () => {
    const a = emptyAnalysis();
    expect(advice(a)[0]).toContain('データがまだ少ない');
    const s = { humanSwingLog: [] as { x: number; y: number; swung: boolean; inZone: boolean }[], humanPitchLog: [] } as unknown as Parameters<typeof accumulate>[1];
    for (let i = 0; i < 20; i++) s.humanSwingLog.push({ x: 0.6, y: 0.3, swung: i < 12, inZone: false }); // chase 60%
    for (let i = 0; i < 20; i++) s.humanSwingLog.push({ x: 0, y: 0.75, swung: true, inZone: true });
    accumulate(a, s);
    const sm = summarize(a);
    expect(sm.chase).toBeCloseTo(0.6);
    expect(sm.zoneSwing).toBe(1);
    expect(advice(a).join()).toContain('ボール球に手を出す割合が60%');
    expect(sanitizeAnalysis(JSON.parse(JSON.stringify(a)))).toEqual(a);
  });
});
