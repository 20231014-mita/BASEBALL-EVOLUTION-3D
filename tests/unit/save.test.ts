import 'fake-indexeddb/auto';
import { describe, expect, test, beforeEach } from 'vitest';
import { createLeague } from '../../src/core/season';
import { checksum, deleteSave, emptyRecords, exportJSON, getBackend, listSlots, parseImport, readSave, resetBackend, writeSave, type SaveData, migrate } from '../../src/save/db';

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
    expect(m.version).toBe(2);
    expect(m.records.totalGames).toBe(0);
  });
  test('delete', async () => {
    await writeSave(data(0));
    await deleteSave(0);
    expect((await readSave(0)).data).toBeUndefined();
    expect(checksum('a')).not.toBe(checksum('b'));
  });
});
