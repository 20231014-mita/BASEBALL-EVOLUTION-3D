import { expect, test } from '@playwright/test';
import { matchInfo, newGame, playInputs, waitSaved } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
});

test('タイトル → 新規ゲーム → ホーム、オートセーブとリロード復元', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle(/BASEBALL EVOLUTION 3D/);
  await expect(page.getByTestId('title-screen')).toBeVisible();
  await newGame(page, 2);
  await waitSaved(page);
  for (const m of ['exhibition', 'season', 'training', 'career', 'manager', 'team', 'challenge', 'derby', 'practice', 'records', 'settings']) {
    await expect(page.getByTestId(`menu-${m}`)).toBeVisible();
  }
  await page.reload();
  await expect(page.getByTestId('slot-0')).toContainText('つづきから');
  await page.getByTestId('slot-0').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test('オープン戦：3D試合が進行し、中断保存・リロード後に再開できる', async ({ page }) => {
  test.setTimeout(180_000);
  await newGame(page);
  await page.getByTestId('menu-exhibition').click();
  await page.getByTestId('inn-1').click();
  await page.getByTestId('start-match').click();
  await expect(page.getByTestId('match-screen')).toBeVisible();
  await expect(page.locator('[data-testid=match-screen] canvas.game-canvas')).toBeVisible();
  await expect(page.getByTestId('scoreboard')).toBeVisible();
  // play until at least 3 pitches were thrown (slow software-GL CI machines need more time)
  const deadline = Date.now() + 90_000;
  let info = await matchInfo(page);
  while ((!info || info.pitches <= 2) && Date.now() < deadline) {
    await playInputs(page, 5_000);
    info = await matchInfo(page);
  }
  expect(info).not.toBeNull();
  expect(info!.pitches).toBeGreaterThan(2);
  // suspend
  await page.getByTestId('pause').click();
  await page.getByTestId('suspend').click();
  await expect(page.getByTestId('resume-exhibition')).toBeVisible();
  await waitSaved(page);
  await page.reload();
  await page.getByTestId('slot-0').click();
  await expect(page.getByTestId('resume-suspended')).toBeVisible();
  await page.getByTestId('resume-suspended').click();
  await page.getByTestId('resume-exhibition').click();
  await expect(page.getByTestId('match-screen')).toBeVisible();
  const after = await matchInfo(page);
  expect(after!.pitches).toBeGreaterThanOrEqual(info!.pitches);
});

test('観戦モードで1イニング試合を最後まで行い結果が記録される', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-exhibition').click();
  await page.getByTestId('inn-1').click();
  await page.getByTestId('control-watch').click();
  await page.getByTestId('start-match').click();
  await expect(page.getByTestId('match-screen')).toBeVisible();
  await page.getByTestId('fast').click();
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 90_000 });
  const info = await matchInfo(page);
  expect(info!.over).toBe(true);
  await page.getByTestId('result-continue').click();
  await page.getByTestId('back').click();
  await page.getByTestId('menu-records').click();
  await expect(page.getByTestId('records-total')).toContainText('試合 1');
});

test('シーズン：1日シミュレートで順位表が進む', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-season').click();
  await page.getByTestId('sim-day').click();
  await expect(page.getByText('2日目')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('tab', { name: '順位表' }).click();
  await expect(page.locator('table.t tbody tr')).toHaveCount(6);
});

test('チーム編成：チーム名の変更がリロード後も保持される', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-team').click();
  await page.getByTestId('team-name').fill('テストタイガース');
  await expect(page.getByTestId('save-indicator')).toHaveText(/保存中|保存済み/);
  await waitSaved(page);
  await page.reload();
  await page.getByTestId('slot-0').click();
  await page.getByTestId('menu-team').click();
  await expect(page.getByTestId('team-name')).toHaveValue('テストタイガース');
  await page.getByRole('tab', { name: '打順・守備' }).click();
  await page.getByTestId('auto-lineup').click();
  await expect(page.getByText('おまかせでオーダーを組みました')).toBeVisible();
  // 守備位置ダイヤモンドに9人+先発投手のカード、タップで選手カード
  await expect(page.getByTestId('lineup-diamond').locator('.mcard')).toHaveCount(10);
  await page.getByTestId('mcard-SS').click();
  await expect(page.getByTestId('player-card')).toContainText('弾道');
  await expect(page.getByTestId('player-card')).toContainText('ミート');
});

test('選手育成：作成・練習・リロード後も継続できる', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-training').click();
  await page.getByTestId('tr-name').fill('育成 一郎');
  await page.getByTestId('tr-pos-CF').click();
  await page.getByTestId('tr-start').click();
  await page.getByTestId('tr-act-batting').click();
  await expect(page.getByTestId('tr-result')).toContainText('打撃練習');
  await page.getByTestId('tr-act-game').click();
  await expect(page.getByTestId('tr-player')).toContainText('育成 一郎');
  await waitSaved(page);
  await page.reload();
  await page.getByTestId('slot-0').click();
  await page.getByTestId('menu-training').click();
  await expect(page.getByTestId('tr-player')).toContainText('育成 一郎');
  await expect(page.getByText('1年目 6月')).toBeVisible();
});

test('キャリアモード：開始して1試合シミュレート', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-career').click();
  await page.getByTestId('career-new').click();
  await page.getByTestId('career-name').fill('キャリア 次郎');
  await page.getByTestId('career-start').click();
  await expect(page.getByTestId('career-header')).toContainText('キャリア 次郎');
  await page.getByTestId('sim-day').click();
  await expect(page.getByTestId('career-header')).toContainText('1試合', { timeout: 30_000 });
});

test('ホームラン競争：スイングするとアウト/本数が記録される', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-derby').click();
  await page.getByTestId('start-derby').click();
  await expect(page.getByTestId('drill-screen')).toBeVisible();
  for (let i = 0; i < 4; i++) { await page.waitForTimeout(1800); await page.getByTestId('swing').dispatchEvent('pointerdown'); }
  await expect(page.getByTestId('drill-stat')).not.toContainText('アウト 0/10', { timeout: 20_000 });
  await page.getByTestId('pause').click();
  await page.getByTestId('drill-exit').click();
  await expect(page.getByTestId('derby-last')).toBeVisible();
});

test('練習モード：チュートリアルとピッチング練習', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-practice').click();
  await page.getByTestId('drill-tutorial').click();
  await page.getByTestId('start-practice').click();
  await expect(page.getByTestId('tutorial-step')).toContainText('STEP 1');
  await page.getByTestId('pause').click();
  await page.getByTestId('drill-exit').click();
  await page.getByTestId('drill-pitching').click();
  await page.getByTestId('start-practice').click();
  await expect(page.getByTestId('throw')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('pitch-diagram')).toBeVisible();
  await page.getByTestId('pitch-auto').click();
  await expect(page.getByTestId('subtitle')).toContainText('配球おまかせ');
  await page.getByTestId('throw').dispatchEvent('pointerdown');
  await expect(page.getByTestId('drill-stat')).toContainText('1球', { timeout: 20_000 });
});

test('設定：バックアップ書き出し→読み込み、スロット削除（確認あり）', async ({ page }) => {
  await newGame(page);
  await page.getByTestId('menu-settings').click();
  await page.getByTestId('quality-low').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  const path = await dl.path();
  const fs = await import('node:fs');
  const text = fs.readFileSync(path!, 'utf8');
  expect(text).toContain('BASEBALL_EVOLUTION_3D');
  await page.getByTestId('import-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByText('バックアップを読み込みました')).toBeVisible();
  // broken file is rejected with a message
  await page.getByTestId('import-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"broken":') });
  await expect(page.locator('.toast').last()).toBeVisible();
  // delete with confirmation
  await page.getByTestId('delete-slot').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('title-screen')).toBeVisible();
  await expect(page.getByTestId('slot-0')).toContainText('はじめから');
  // regression (4-1): the deleted data must not come back after a reload
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.getByTestId('slot-0')).toContainText('はじめから');
});

test('PWA：マニフェスト・Service Workerでオフライン起動できる', async ({ page, context }) => {
  await page.goto('./');
  const manifest = await page.evaluate(async () => (await fetch('./manifest.webmanifest')).json());
  expect(manifest.name).toBe('BASEBALL EVOLUTION 3D');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  // wait for precache to finish
  await page.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith('be3d-')));
  await page.waitForTimeout(1500);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('title-screen')).toBeVisible();
  await page.getByTestId('slot-0').click();
  await page.getByTestId('team-0').click();
  await page.getByTestId('menu-practice').click();
  await expect(page.getByTestId('start-practice')).toBeVisible();
  await context.setOffline(false);
});
