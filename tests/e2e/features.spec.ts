import { expect, test } from '@playwright/test';
import { matchInfo, newGame } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
});

test('記録画面：実績一覧とデータ分析（データ不足の案内）が表示される', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-records').click();
  await expect(page.getByTestId('achievements')).toContainText('実績・称号（0/');
  await expect(page.getByTestId('ach-first_win')).toContainText('🔒');
  await expect(page.getByTestId('heat-bat')).toBeVisible();
  await expect(page.getByTestId('advice')).toContainText('データがまだ少ない');
});

test('チャレンジ：サヨナラの場面から始まり、やめると失敗として記録される', async ({ page }) => {
  test.setTimeout(120_000);
  await newGame(page);
  await page.getByTestId('menu-challenge').click();
  await expect(page.getByTestId('challenge-screen')).toBeVisible();
  await expect(page.getByTestId('challenge-walkoff')).toContainText('挑戦 0回');
  await page.getByTestId('start-walkoff').click();
  await expect(page.locator('[data-testid=match-screen] canvas.game-canvas')).toBeVisible();
  const info = await matchInfo(page);
  expect(info).toMatchObject({ inning: 9, half: 'bottom', outs: 2 });
  const bases = await page.evaluate(() => (window as unknown as { __be3d: { match: { s: { bases: unknown[] } } } }).__be3d.match.s.bases.filter(Boolean).length);
  expect(bases).toBe(3);
  await expect(page.getByTestId('score-home')).toHaveText('3');
  await expect(page.getByTestId('score-away')).toHaveText('5');
  await page.getByTestId('pause').click();
  await expect(page.getByTestId('suspend')).toHaveCount(0); // challenges cannot be suspended
  await page.getByTestId('quit').click();
  await page.getByTestId('quit-yes').click();
  await expect(page.getByTestId('challenge-walkoff')).toContainText('挑戦 1回');
});
