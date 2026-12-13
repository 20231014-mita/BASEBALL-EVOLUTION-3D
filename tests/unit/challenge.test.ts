import { describe, expect, test } from 'vitest';
import { Rng } from '../../src/core/rng';
import { makeTeam, TEAM_TEMPLATES } from '../../src/core/generate';
import { Match } from '../../src/core/match';
import { simulateMatch } from '../../src/core/engine';
import { CHALLENGES, cleared, sanitizeChallengeRecords, setupChallenge } from '../../src/core/challenge';

function teams(seed = 1) {
  const rng = new Rng(seed);
  const a = makeTeam(rng, TEAM_TEMPLATES[0], 55, 0), b = makeTeam(rng, TEAM_TEMPLATES[1], 60, 1);
  return { user: a.team, opp: b.team, players: Object.fromEntries([...a.players, ...b.players].map((p) => [p.id, p])) };
}

describe('challenge mode', () => {
  for (const c of CHALLENGES) {
    test(`${c.id}: situation is set up exactly and the game can be finished`, async () => {
      const { user, opp, players } = teams();
      const st = setupChallenge(c, user, opp, players, 0, 77);
      const m = new Match(st);
      expect(m.validate()).toEqual([]);
      const userSide = c.userHome ? 'home' : 'away';
      expect(st[userSide].control).toBe('human');
      expect([st.inning, st.half, st.outs]).toEqual([c.inning, c.half, c.outs]);
      expect(st.bases.map(Boolean)).toEqual(c.bases);
      expect(st.score[userSide]).toBe(c.score[0]);
      // headless: let the CPU play both sides to the end; result must be consistent
      st.away.control = 'cpu'; st.home.control = 'cpu';
      const end = await simulateMatch(st);
      expect(end.over).toBe(true);
      expect(new Match(end).validate()).toEqual([]);
      expect(cleared(end, userSide)).toBe(end.winner === userSide);
    });
  }
  test('records are sanitized', () => {
    expect(sanitizeChallengeRecords({ walkoff: { tries: 3, clears: 9, firstClearAt: 5 }, bogus: { tries: 1 }, closer: 'x' }))
      .toEqual({ walkoff: { tries: 3, clears: 3, firstClearAt: 5 } });
    expect(sanitizeChallengeRecords(null)).toEqual({});
  });
});
