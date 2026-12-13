import 'fake-indexeddb/auto';
import { describe, expect, test, beforeEach } from 'vitest';
import { createLeague } from '../../src/core/season';
import { checksum, deleteSave, emptyRecords, exportJSON, getBackend, listSlots, parseImport, readSave, resetBackend, writeSave, type SaveData, migrate, listBackups, readBackup, SAVE_VERSION, APP_ID, flushQueue, isDeleted } from '../../src/save/db';

function data(slot = 0): SaveData {
  const league = createLeague({ userTemplate: 2, gamesPerTeam: 10, innings: 9, dh: true, difficulty: 3, control: 'play', seed: 11 });
  return { version: 2, slot, createdAt: Date.now(), updatedAt: Date.now(), playSeconds: 0, league, records: emptyRecords() };
}

describe('save system', () => {
  beforeEach(() => resetBackend());
  test('uses IndexedDB and round-trips', async () => {
    const b = await getBackend();
    expect(b.name).toBe('IndexedDB');
    const d = data(0);
    d.league.teams[0].name = 'テストチーム';
    const r = await writeSave(d);
    expect(r.ok).toBe(true);
    const l = await readSave(0);
    expect(l.data!.league.teams[0].name).toBe('テストチーム');
    const slots = await listSlots();
    expect(slots[0]).not.toBeNull();
    expect(slots[1]).toBeNull();
  });
  test('recovers from corruption using the backup', async () => {
    const d = data(1);
    await writeSave(d);
    d.league.year = 2030;
    await writeSave(d);
    const b = await getBackend();
    const rec = await b.get('slots', '1');
    rec!.json = rec!.json.slice(0, rec!.json.length - 50); // truncated write
    await b.put('slots', '1', rec!);
    const l = await readSave(1);
    expect(l.recovered).toBe(true);
    expect(l.data!.league.year).toBe(2027);
  });
  test('export / import with checksum', () => {
    const d = data(2);
    const txt = exportJSON(d);
    const p = parseImport(txt);
    expect(p.error).toBeUndefined();
    expect(p.data!.league.teams.length).toBe(6);
    const tampered = txt.replace('"year":2027', '"year":1999');
    expect(parseImport(tampered).error).toBeTruthy();
    expect(parseImport('{bad').error).toBeTruthy();
    expect(parseImport(JSON.stringify({ app: 'other' })).error).toBeTruthy();
  });
  test('migrates old versions', () => {
    const d = data(0) as unknown as Record<string, unknown>;
    d.version = 1; delete d.records; delete d.playSeconds;
    const m = migrate(d);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.records.totalGames).toBe(0);
    expect(m.saveId).toBeTruthy();
    expect(m.ext).toEqual({});
  });
  test('old v2 data stored on disk loads and is upgraded', async () => {
    const d = data(0) as unknown as Record<string, unknown>;
    d.version = 2; delete d.saveId; delete d.rev;
    const json = JSON.stringify(d);
    const b = await getBackend();
    await b.put('slots', '0', { slot: 0, meta: { slot: 0, updatedAt: 1, summary: '', version: 2 }, json, checksum: checksum(json) });
    const l = await readSave(0);
    expect(l.error).toBeUndefined();
    expect(l.data!.version).toBe(SAVE_VERSION);
    expect(l.data!.saveId).toBeTruthy();
  });
  test('delete', async () => {
    await writeSave(data(0));
    await deleteSave(0);
    expect((await readSave(0)).data).toBeUndefined();
    expect(checksum('a')).not.toBe(checksum('b'));
  });

  // ---- 4-1: deleted data must not come back
  test('a late autosave after deletion cannot resurrect the slot', async () => {
    const d = data(0);
    expect((await writeSave(d)).ok).toBe(true);
    const pending = writeSave(d); // still queued when the delete is requested
    await deleteSave(0, d.saveId);
    await pending;
    const late = await writeSave(d); // e.g. closeSlot() saving after the delete
    expect(late.ok).toBe(false);
    expect(late.code).toBe('deleted');
    expect(isDeleted(d.saveId)).toBe(true);
    expect((await readSave(0)).data).toBeUndefined();
    expect(await listBackups(0)).toEqual([]);
  });

  // ---- 4-3: ordering and cross-tab conflicts
  test('concurrent writes are serialized: the newest snapshot wins', async () => {
    const d = data(1);
    const ps: Promise<unknown>[] = [];
    for (let i = 0; i < 6; i++) { d.league.year = 2030 + i; ps.push(writeSave(d)); }
    await Promise.all(ps);
    await flushQueue();
    expect((await readSave(1)).data!.league.year).toBe(2035);
  });
  test('a stale tab cannot overwrite a newer revision written by another tab', async () => {
    const d = data(2);
    await writeSave(d);
    const b = await getBackend();
    const rec = await b.get('slots', '2');
    const other = JSON.parse(rec!.json) as SaveData;
    other.rev = (other.rev ?? 0) + 10;
    other.league.year = 2099;
    const json = JSON.stringify(other);
    await b.put('slots', '2', { ...rec!, json, checksum: checksum(json), meta: { ...rec!.meta, rev: other.rev, writer: 'another-tab' } });
    const r = await writeSave(d);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('conflict');
    expect((await readSave(2)).data!.league.year).toBe(2099);
  });

  // ---- 16: multiple backup generations
  test('backup generations can be listed and restored', async () => {
    const d = data(0);
    d.league.year = 2001; await writeSave(d);
    d.league.year = 2002; await writeSave(d);
    d.league.year = 2003; await writeSave(d);
    const list = await listBackups(0);
    expect(list.length).toBeGreaterThanOrEqual(1);
    expect(list.every((x) => x.ok)).toBe(true);
    const r = await readBackup(0, list[0].key);
    expect(r.data!.league.year).toBe(2002);
  });

  // ---- 4-4: strict validation of imports
  test('rejects hostile / broken imports without throwing', () => {
    const wrap = (dd: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ app: APP_ID, version: SAVE_VERSION, checksum: checksum(JSON.stringify(dd)), data: dd, ...extra });
    for (const bad of ['', 'null', '[]', '123', '"x"', JSON.stringify({ app: APP_ID }), JSON.stringify({ app: APP_ID, data: null, checksum: 'x' }), wrap(null), wrap([]), wrap({ league: null }), wrap({ league: { teams: 'x', players: {} } })]) {
      const r = parseImport(bad);
      expect(r.error, bad.slice(0, 40)).toBeTruthy();
      expect(r.data).toBeUndefined();
    }
    const d = data(0);
    const noSum = JSON.stringify({ app: APP_ID, version: SAVE_VERSION, data: d });
    expect(parseImport(noSum).error).toMatch(/チェックサム/);
    expect(parseImport(wrap(d, { version: SAVE_VERSION + 5 })).error).toMatch(/新しいバージョン/);
    const future = { ...data(0), version: SAVE_VERSION + 1 };
    expect(parseImport(wrap(future)).error).toMatch(/新しいバージョン/);
  });
  test('repairs recoverable problems (ranges, dangling ids, slot, long names)', () => {
    const d = data(0) as SaveData;
    const t = d.league.teams[0];
    const pid = t.roster[3];
    d.league.players[pid].bat.contact = 9999;
    d.league.players[pid].name = '<img src=x onerror=alert(1)>'.repeat(10);
    t.roster.push('does-not-exist');
    t.lineup[0].playerId = 'ghost';
    (d as unknown as Record<string, unknown>).slot = 42;
    d.records.totalGames = -5;
    const r = parseImport(JSON.stringify({ app: APP_ID, version: SAVE_VERSION, checksum: checksum(JSON.stringify(d)), data: d }));
    expect(r.error).toBeUndefined();
    const x = r.data!;
    expect(x.slot).toBe(0);
    expect(x.league.players[pid].bat.contact).toBeLessThanOrEqual(100);
    expect(x.league.players[pid].name.length).toBeLessThanOrEqual(24);
    expect(x.league.teams[0].roster).not.toContain('does-not-exist');
    expect(x.league.teams[0].lineup.every((s) => x.league.teams[0].roster.includes(s.playerId))).toBe(true);
    expect(x.records.totalGames).toBe(0);
    expect(r.fixes!.length).toBeGreaterThan(0);
  });
  test('team without pitchers or missing ratings is rejected', () => {
    const d = data(0) as SaveData;
    const t = d.league.teams[1];
    t.roster = t.roster.filter((id) => !d.league.players[id].isPitcher);
    const r = parseImport(JSON.stringify({ app: APP_ID, version: SAVE_VERSION, checksum: checksum(JSON.stringify(d)), data: d }));
    expect(r.error).toBeTruthy();
    const d2 = data(0) as SaveData;
    delete (d2.league.players[d2.league.teams[0].roster[0]] as unknown as Record<string, unknown>).bat;
    expect(parseImport(JSON.stringify({ app: APP_ID, version: SAVE_VERSION, checksum: checksum(JSON.stringify(d2)), data: d2 })).error).toBeTruthy();
  });
  test('stored data from a newer game version is not overwritten-by-mistake readable as error', async () => {
    const d = { ...data(1), version: SAVE_VERSION + 1 };
    const json = JSON.stringify(d);
    const b = await getBackend();
    await b.put('slots', '1', { slot: 1, meta: { slot: 1, updatedAt: 1, summary: '', version: SAVE_VERSION + 1 }, json, checksum: checksum(json) });
    const r = await readSave(1);
    expect(r.data).toBeUndefined();
    expect(r.error).toMatch(/新しいバージョン/);
  });
});

describe('backup reminder', () => {
  test('asks after 1h of play with no export, 14 days after the last export, and respects snooze', async () => {
    const { needsBackupReminder } = await import('../../src/save/reminder');
    const day = 86400000;
    const now = 100 * day;
    expect(needsBackupReminder(600, 0, 0, now)).toBe(false);
    expect(needsBackupReminder(3600, 0, 0, now)).toBe(true);
    expect(needsBackupReminder(9999, now - 3 * day, 0, now)).toBe(false);
    expect(needsBackupReminder(9999, now - 15 * day, 0, now)).toBe(true);
    expect(needsBackupReminder(9999, now - 15 * day, now + day, now)).toBe(false);
  });
});
