import { expect, test } from '@playwright/test';
import { matchInfo, newGame } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
});

// Each park type and weather builds a 3D scene, shows its conditions in the HUD and the game runs.
const cases = [
  { stadium: 3, time: 'night', weather: 'auto', expect: /ドーム.*ドーム（無風）/ },
  { stadium: 4, time: 'morning', weather: 'rain', expect: /雨/ },
  { stadium: 5, time: 'day', weather: 'cloudy', expect: /くもり/ },
  { stadium: 6, time: 'evening', weather: 'clear', expect: /晴れ/ },
];
for (const c of cases) {
  test(`球場${c.stadium}（${c.time}・${c.weather}）で試合が始まり天候が表示される`, async ({ page }) => {
    test.setTimeout(150_000);
    await newGame(page);
    await page.getByTestId('menu-settings').click();
    await page.getByTestId(`weather-${c.weather}`).click();
    await page.getByTestId('back').click();
    await page.getByTestId('menu-exhibition').click();
    await page.getByTestId('inn-1').click();
    await page.getByTestId('stadium-select').selectOption(String(c.stadium));
    await page.getByTestId('time-select').selectOption(c.time);
    await page.getByTestId('control-watch').click();
    await page.getByTestId('start-match').click();
    await expect(page.locator('[data-testid=match-screen] canvas.game-canvas')).toBeVisible();
    await expect(page.getByTestId('weather')).toHaveText(c.expect);
    const st = await page.evaluate(() => (window as unknown as { __be3d: { match: { s: { settings: { stadium: number; weather: string; time: string } } } } }).__be3d.match.s.settings);
    expect(st.stadium).toBe(c.stadium);
    expect(st.time).toBe(c.time);
    if (c.weather !== 'auto') expect(st.weather).toBe(c.weather);
    // the game advances in this park
    await expect.poll(async () => (await matchInfo(page))?.pitches ?? 0, { timeout: 90_000 }).toBeGreaterThan(2);
  });
}
