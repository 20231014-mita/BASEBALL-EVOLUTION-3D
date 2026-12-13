import { expect, test } from '@playwright/test';
import { newGame } from './helpers';

test('スマホ：タッチでメニュー操作と試合画面の表示', async ({ page }) => {
  await newGame(page, 1);
  await page.getByTestId('menu-exhibition').tap();
  await page.getByTestId('inn-1').tap();
  await page.getByTestId('start-match').tap();
  await expect(page.getByTestId('match-screen')).toBeVisible();
  await expect(page.getByTestId('scoreboard')).toBeVisible();
  // user's team bats or pitches: a large action button becomes available
  await expect(page.getByTestId('throw').or(page.getByTestId('swing'))).toBeVisible({ timeout: 20_000 });
  const box = await page.getByTestId('throw').or(page.getByTestId('swing')).boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(56);
});
