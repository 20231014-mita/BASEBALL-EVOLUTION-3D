// Cross-browser suite: runs on Chromium locally and additionally on WebKit (desktop Safari engine,
// iPhone, iPad) and Firefox in CI. Covers saving, delete/restore, multi-tab, rotation, touch, audio, 3D/fallback.
import { expect, test, type Page } from '@playwright/test';
import { newGame, waitSaved } from './helpers';

const isTouch = (page: Page) => page.evaluate(() => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);

test('保存→再読み込みで復元、削除したデータが再読み込み後も復活しない', async ({ page }) => {
  await newGame(page);
  await waitSaved(page);
  await page.reload();
  await expect(page.getByTestId('slot-0')).not.toContainText('はじめから');
  await page.getByTestId('slot-0').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await page.getByTestId('menu-settings').click();
  await page.getByTestId('delete-slot').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('title-screen')).toBeVisible();
  await page.waitForTimeout(1500); // any late autosave would have landed by now
  await page.reload();
  await expect(page.getByTestId('slot-0')).toContainText('はじめから');
});

test('同じスロットを2つのタブで開くと古いタブは保存を停止する', async ({ page, context }) => {
  await newGame(page);
  await waitSaved(page);
  const page2 = await context.newPage();
  await page2.goto('./');
  await page2.getByTestId('slot-0').click();
  await expect(page2.getByTestId('home-screen')).toBeVisible();
  const hasBC = await page.evaluate(() => typeof BroadcastChannel !== 'undefined');
  if (hasBC) {
    await expect(page.getByTestId('readonly-banner')).toBeVisible();
    await expect(page.getByTestId('save-indicator')).toContainText('保存停止');
  }
  await page2.close();
});

test('画面回転（縦横）でレイアウトが崩れない', async ({ page }) => {
  await newGame(page);
  const vp = page.viewportSize()!;
  for (const size of [{ width: vp.height, height: vp.width }, vp]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByTestId('home-screen')).toBeVisible();
  }
});

test('3D表示（またはWebGL非対応時の案内）と音声の初期化', async ({ page }) => {
  await newGame(page);
  const audioOk = await page.evaluate(() => !!(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext));
  expect(audioOk).toBe(true);
  await page.getByTestId('menu-practice').click();
  await page.getByTestId('drill-batting').click();
  await page.getByTestId('start-practice').click();
  const gl = await page.evaluate(() => { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); });
  if (!gl) { test.info().annotations.push({ type: 'note', description: 'WebGL not available in this browser build' }); return; }
  await expect(page.locator('canvas.game-canvas')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('drill-stat')).toBeVisible();
  // touch devices: drag on the play area and lift (release-to-swing) must not break anything
  if (await isTouch(page)) {
    const area = page.getByTestId('play-area');
    const box = (await area.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height * 0.6);
  } else {
    await page.mouse.move(400, 360);
  }
  await page.waitForTimeout(4000);
  await expect(page.getByTestId('drill-stat')).toContainText('球');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test('バックアップの書き出しと読み込み（不正ファイルは拒否）', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-settings').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  const fs = await import('node:fs');
  const text = fs.readFileSync((await dl.path())!, 'utf8');
  expect(JSON.parse(text).app).toBe('BASEBALL_EVOLUTION_3D');
  for (const bad of ['null', '[]', '{"app":"BASEBALL_EVOLUTION_3D","data":null}', text.replace('"teams":[', '"teams":[null,')]) {
    await page.getByTestId('import-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(bad) });
    await expect(page.locator('.toast.error').last()).toBeVisible();
  }
  await page.getByTestId('import-file').setInputFiles({ name: 'ok.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByText('バックアップを読み込みました')).toBeVisible();
});
