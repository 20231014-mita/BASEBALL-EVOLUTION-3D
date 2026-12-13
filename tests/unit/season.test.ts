import { describe, expect, test } from 'vitest';
import { Rng } from '../../src/core/rng';
import { createLeague, simulateOthers, endDay, userGameToday, simGame, standings, startNextSeason, runDraft, evaluateTrade, executeTrade, leaders, team } from '../../src/core/season';
import { applyTraining, gainXp, buyAbility, upgradeBat, xpToNext } from '../../src/core/development';
import { createSession, createTrainingPlayer, doTurn } from '../../src/core/training';

async function playSeason(lg: ReturnType<typeof createLeague>, rng: Rng) {
  let guard = 0;
  while (lg.phase !== 'offseason' && guard++ < 500) {
    await simulateOthers(lg, rng);
    const ug = userGameToday(lg);
    if (ug) await simGame(lg, ug, rng);
    endDay(lg, rng);
  }
}

describe('season', () => {
  test('full season with playoffs, awards and a second season', async () => {
    const rng = new Rng(7);
    const lg = createLeague({ userTemplate: 0, gamesPerTeam: 10, innings: 3, dh: true, difficulty: 3, control: 'play', seed: 7 });
    expect(lg.schedule.filter((g) => g.away === lg.userTeamId || g.home === lg.userTeamId).length).toBe(10);
    await playSeason(lg, rng);
    expect(lg.phase).toBe('offseason');
    expect(lg.champion).toBeTruthy();
    const st = standings(lg);
    expect(st.reduce((a, r) => a + r.w + r.l + r.t, 0)).toBe(6 * 10);
    expect(lg.history[0].awards.length).toBeGreaterThan(4);
    // season stats recorded
    const any = Object.values(lg.players).some((p) => p.season.bat.H > 0);
    expect(any).toBe(true);
    expect(leaders(lg, 'HR').length).toBeGreaterThan(0);
    const before = team(lg, lg.userTeamId).roster.length;
    // the user lists several wishes (others may be taken earlier by CPU teams)
    const wishes = lg.draftPool.slice(0, 8).map((p) => p.id);
    runDraft(lg, wishes, rng);
    const after = team(lg, lg.userTeamId).roster;
    expect(after.length).toBeGreaterThan(before);
    expect(after.some((id) => wishes.includes(id))).toBe(true);
    startNextSeason(lg, rng);
    expect(lg.year).toBe(2028);
    expect(lg.phase).toBe('regular');
    for (const t of lg.teams) {
      expect(t.lineup.length).toBe(9);
      expect(t.rotation.length).toBe(5);
    }
    await playSeason(lg, rng);
    expect(lg.history.length).toBe(2);
    const p = Object.values(lg.players).find((x) => x.history.length === 2);
    expect(p).toBeTruthy();
  }, 120000);

  test('trades are value based', () => {
    const lg = createLeague({ userTemplate: 0, gamesPerTeam: 10, innings: 9, dh: true, difficulty: 3, control: 'play', seed: 3 });
    const mine = team(lg, lg.userTeamId);
    const other = lg.teams[1];
    const best = [...mine.roster].sort((a, b) => lg.players[b].bat.power - lg.players[a].bat.power);
    const worstOther = [...other.roster].sort((a, b) => lg.players[a].level - lg.players[b].level)[0];
    const r = evaluateTrade(lg, [best[0], best[1]], [worstOther]);
    expect(typeof r.accept).toBe('boolean');
    if (r.accept) {
      expect(executeTrade(lg, other.id, [best[0], best[1]], [worstOther])).toBe(true);
      expect(mine.roster).toContain(worstOther);
      expect(other.roster).toContain(best[0]);
    }
    const bad = evaluateTrade(lg, [worstOther], [best[0]]);
    expect(bad.accept).toBe(false);
  });
});

describe('development', () => {
  test('xp leveling grants points', () => {
    const lg = createLeague({ userTemplate: 0, gamesPerTeam: 10, innings: 9, dh: true, difficulty: 3, control: 'play', seed: 4 });
    const p = Object.values(lg.players).find((x) => !x.isPitcher)!;
    const lvl = p.level, pts = p.points;
    gainXp(p, xpToNext(p.level) * 3);
    expect(p.level).toBeGreaterThan(lvl);
    expect(p.points).toBeGreaterThan(pts);
    p.points = 500;
    const c = p.bat.contact;
    expect(upgradeBat(p, 'contact')).toBe(true);
    expect(p.bat.contact).toBeGreaterThan(c);
    p.level = 10;
    expect(buyAbility(p, 'avgHitter') || p.abilities.includes('avgHitter')).toBe(true);
    expect(buyAbility(p, 'kire')).toBe(false); // pitcher-only
  });
  test('training improves stats and adds fatigue', () => {
    const rng = new Rng(1);
    const p = createTrainingPlayer({ name: 'テスト 太郎', pos: 'SS', bats: 'R', throws: 'R', appearance: { skin: 0, hair: 0, height: 178, build: 1, beard: false }, growth: 'normal', number: 7 }, rng);
    const s = createSession(p);
    const c0 = p.bat.contact;
    for (let i = 0; i < 6; i++) { doTurn(s, 'batting', rng); doTurn(s, 'rest', rng); }
    expect(p.bat.contact).toBeGreaterThan(c0);
    applyTraining(p, 'power', rng);
    expect(s.turn).toBe(12);
    for (let i = s.turn; i < s.maxTurns; i++) doTurn(s, i % 3 === 2 ? 'rest' : 'defense', rng);
    expect(s.finished).toBe(true);
  });
});
