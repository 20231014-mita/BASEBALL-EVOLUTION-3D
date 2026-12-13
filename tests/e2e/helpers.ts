import { expect, type Page } from '@playwright/test';

/** Start a fresh save in slot 1 with the given team template. */
export async function newGame(page: Page, team = 0) {
  await page.goto('./');
  await page.getByTestId('slot-0').click();
  await page.getByTestId(`team-${team}`).click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
}

export async function waitSaved(page: Page) {
  await expect(page.getByTestId('save-indicator')).toHaveText(/保存済み/, { timeout: 15_000 });
}

/** Reads live match state exposed for debugging/tests. */
export async function matchInfo(page: Page) {
  return page.evaluate(() => {
    const g = (window as unknown as { __be3d?: { match: { s: { inning: number; half: string; outs: number; balls: number; strikes: number; log: unknown[]; over: boolean; score: { away: number; home: number }; away: { pitches: Record<string, number> }; home: { pitches: Record<string, number> } } } } }).__be3d;
    if (!g) return null;
    const s = g.match.s;
    const pitches = Object.values(s.away.pitches).reduce((a, b) => a + b, 0) + Object.values(s.home.pitches).reduce((a, b) => a + b, 0);
    return { inning: s.inning, half: s.half, outs: s.outs, balls: s.balls, strikes: s.strikes, log: s.log.length, over: s.over, pitches, score: s.score };
  });
}

/** Plays inputs (throw / swing) for a while. */
export async function playInputs(page: Page, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.getByTestId('result').isVisible().catch(() => false)) return;
    if (await page.getByTestId('throw').isVisible().catch(() => false)) await page.keyboard.press('Space');
    else if (await page.getByTestId('swing').isVisible().catch(() => false)) { await page.waitForTimeout(1200); await page.keyboard.press('Space'); }
    await page.waitForTimeout(700);
  }
}
