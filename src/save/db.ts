// Persistence layer: IndexedDB (primary) with localStorage fallback.
// Every write stores a checksum and keeps the previous good copy as a backup,
// so a corrupted/partial write can be recovered.
import type { League } from '../core/season';
import type { MatchState } from '../core/match';
import type { TrainingSession } from '../core/training';
import { cleanText, sanitizeSave } from './validate';

export const SAVE_VERSION = 3;
export const APP_ID = 'BASEBALL_EVOLUTION_3D';
/** 'dev' builds (published under /dev/) keep their data apart from the production game */
export const CHANNEL: 'prod' | 'dev' = (import.meta.env?.VITE_CHANNEL === 'dev' ? 'dev' : 'prod');
const NS = CHANNEL === 'dev' ? 'be3d-dev' : 'be3d';
const DB_NAME = NS;
const DB_VER = 1;

export interface Records {
  derbyBestHR: number;
  derbyBestName: string;
  longestHR: number;
  longestHRName: string;
  gameHistory: { date: string; mode: string; away: string; home: string; score: string; result: string }[];
  totalGames: number;
  wins: number;
  losses: number;
  ties: number;
}

export interface SuspendedMatch {
  kind: 'exhibition' | 'season' | 'career' | 'manager';
  state: MatchState;
  gameId?: string;
  savedAt: number;
}

export interface SaveData {
  version: number;
  slot: number;
  /** identity of this save (stays the same across writes, new on new game / import) */
  saveId?: string;
  /** monotonically increasing write counter, used to refuse stale overwrites */
  rev?: number;
  createdAt: number;
  updatedAt: number;
  playSeconds: number;
  league: League; // main world: teams/players (also used for exhibition and team edit)
  career?: League;
  training?: TrainingSession;
  records: Records;
  suspended?: SuspendedMatch;
  /** feature data added in later versions (kept generic so older builds never lose it) */
  ext?: Record<string, unknown>;
}

export interface SlotMeta { slot: number; updatedAt: number; summary: string; version: number; saveId?: string; rev?: number; writer?: string }

interface StoredRecord { slot: number; meta: SlotMeta; json: string; checksum: string }

/** random id of this browser tab (used to recognise our own writes) */
export const TAB_ID = Math.random().toString(36).slice(2, 10);

export function checksum(s: string): string {
  // FNV-1a 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0') + ':' + s.length.toString(16);
}

export function emptyRecords(): Records {
  return { derbyBestHR: 0, derbyBestName: '', longestHR: 0, longestHRName: '', gameHistory: [], totalGames: 0, wins: 0, losses: 0, ties: 0 };
}

export function newSaveId(): string {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Upgrade old save formats (input must already be sanitized). */
export function migrate(d: Record<string, unknown>): SaveData {
  const data = d as unknown as SaveData;
  let v = (data.version as number) ?? 1;
  if (v < 2) {
    // v1 had no records / playSeconds
    data.records = { ...emptyRecords(), ...(data.records ?? {}) };
    data.playSeconds = data.playSeconds ?? 0;
    v = 2;
  }
  if (v < 3) {
    // v3: save identity + revision counter + extension area
    data.saveId = data.saveId ?? newSaveId();
    data.rev = data.rev ?? 1;
    data.ext = data.ext ?? {};
    v = 3;
  }
  data.records = { ...emptyRecords(), ...data.records };
  const r = data.records;
  for (const k of ['derbyBestHR', 'longestHR', 'totalGames', 'wins', 'losses', 'ties'] as const) r[k] = Number.isFinite(r[k]) && r[k] >= 0 ? r[k] : 0;
  r.gameHistory = Array.isArray(r.gameHistory) ? r.gameHistory.slice(-200) : [];
  r.derbyBestName = cleanText(r.derbyBestName, 30);
  r.longestHRName = cleanText(r.longestHRName, 30);
  if (!data.ext || typeof data.ext !== 'object') data.ext = {};
  if (!data.saveId) data.saveId = newSaveId();
  if (!Number.isFinite(data.rev)) data.rev = 1;
  data.version = SAVE_VERSION;
  return data;
}

/** Validate + repair + migrate. Never throws. */
export function loadSaveObject(raw: unknown): { data?: SaveData; error?: string; fixes: string[] } {
  const r = sanitizeSave<SaveData>(raw, SAVE_VERSION, SLOT_COUNT);
  if (!r.data) return { error: r.error, fixes: r.fixes };
  try {
    return { data: migrate(r.data as unknown as Record<string, unknown>), fixes: r.fixes };
  } catch (e) {
    return { error: `データの移行に失敗しました（${(e as Error).message}）`, fixes: r.fixes };
  }
}

/** quick structural check (kept for callers/tests) */
export function validateSave(d: unknown): d is SaveData {
  return !!loadSaveObject(structuredCloneSafe(d)).data;
}
function structuredCloneSafe<T>(v: T): T {
  try { return JSON.parse(JSON.stringify(v)) as T; } catch { return v; }
}

function summarize(d: SaveData): string {
  const t = d.league.teams.find((x) => x.id === d.league.userTeamId);
  return `${t ? t.city + t.name : ''} ${d.league.year}年 ${d.league.phase === 'regular' ? `${d.league.day}日目` : d.league.phase}`;
}

// ---------------- storage backends ----------------
interface Backend {
  get(store: string, key: string): Promise<StoredRecord | undefined>;
  put(store: string, key: string, v: StoredRecord): Promise<void>;
  del(store: string, key: string): Promise<void>;
  keys(store: string): Promise<string[]>;
  name: string;
}

function idbBackend(): Promise<Backend> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB_NAME, DB_VER); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['slots', 'backups', 'kv']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
    req.onsuccess = () => {
      const db = req.result;
      // another tab upgrading the schema: close so it can proceed
      db.onversionchange = () => db.close();
      const tx = <T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) =>
        new Promise<T>((res, rej) => {
          const t = db.transaction(store, mode);
          const r = fn(t.objectStore(store));
          t.oncomplete = () => res(r.result);
          t.onerror = () => rej(t.error);
          t.onabort = () => rej(t.error ?? new Error('aborted'));
        });
      resolve({
        name: 'IndexedDB',
        get: (s, k) => tx(s, 'readonly', (o) => o.get(k)) as Promise<StoredRecord | undefined>,
        put: async (s, k, v) => { await tx(s, 'readwrite', (o) => o.put(v, k)); },
        del: async (s, k) => { await tx(s, 'readwrite', (o) => o.delete(k)); },
        keys: async (s) => ((await tx(s, 'readonly', (o) => o.getAllKeys())) as IDBValidKey[]).map(String),
      });
    };
  });
}

function lsBackend(): Backend {
  const key = (s: string, k: string) => `${NS}:${s}:${k}`;
  return {
    name: 'localStorage',
    async get(s, k) {
      const v = localStorage.getItem(key(s, k));
      if (!v) return undefined;
      try { return JSON.parse(v); } catch { return undefined; }
    },
    async put(s, k, v) { localStorage.setItem(key(s, k), JSON.stringify(v)); },
    async del(s, k) { localStorage.removeItem(key(s, k)); },
    async keys(s) {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k.startsWith(`${NS}:${s}:`)) out.push(k.slice(`${NS}:${s}:`.length));
      }
      return out;
    },
  };
}

let backendP: Promise<Backend> | null = null;
export function getBackend(): Promise<Backend> {
  if (!backendP) {
    backendP = idbBackend().catch(() => lsBackend());
  }
  return backendP;
}
/** for tests */
export function resetBackend(b?: Backend) {
  backendP = b ? Promise.resolve(b) : null;
  deletedIds.clear();
  queue = Promise.resolve();
}

export const SLOT_COUNT = 3;
/** older generations kept per slot (besides the immediate previous copy) */
export const BACKUP_GENERATIONS = 3;
/** minimum age of the newest generation before a new one is taken */
const GENERATION_INTERVAL_MS = 15 * 60 * 1000;

// ---------------- write queue / cross-tab ----------------
// Every storage write goes through one promise chain, so two saves never interleave
// (an older snapshot can never land after a newer one from this tab).
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}
/** wait until every queued write has finished */
export function flushQueue(): Promise<void> {
  return queue.then(() => undefined, () => undefined);
}

/** saveIds deleted in this tab or announced as deleted by another tab: never written again */
const deletedIds = new Set<string>();

export type SaveEvent =
  | { type: 'saved'; slot: number; saveId?: string; rev?: number; tab: string }
  | { type: 'deleted'; slot: number; saveId?: string; tab: string }
  | { type: 'opened'; slot: number; saveId?: string; tab: string };
const channel: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`${NS}-save`) : null;
const listeners = new Set<(e: SaveEvent) => void>();
channel?.addEventListener('message', (m: MessageEvent<SaveEvent>) => {
  const e = m.data;
  if (!e || e.tab === TAB_ID) return;
  if (e.type === 'deleted' && e.saveId) deletedIds.add(e.saveId);
  for (const l of listeners) l(e);
});
export function onSaveEvent(fn: (e: SaveEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
type NoTab<E> = E extends unknown ? Omit<E, 'tab'> : never;
export function announce(e: NoTab<SaveEvent>): void {
  try { channel?.postMessage({ ...e, tab: TAB_ID }); } catch { /* ignore */ }
}

export async function listSlots(): Promise<(SlotMeta | null)[]> {
  const b = await getBackend();
  const out: (SlotMeta | null)[] = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const r = await b.get('slots', String(i)).catch(() => undefined);
    out.push(r?.meta ?? null);
  }
  return out;
}

export interface SaveResult { ok: boolean; error?: string; backend?: string; code?: 'deleted' | 'conflict' | 'quota' | 'verify' | 'io' }

function errMessage(e: unknown): { msg: string; code: SaveResult['code'] } {
  const name = (e as Error)?.name;
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return { msg: 'ストレージの空き容量が不足しています', code: 'quota' };
  return { msg: `保存に失敗しました（${(e as Error)?.message ?? e}）`, code: 'io' };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Write a save. Writes are serialized; a write is refused when
 *  - the save was deleted (in this tab or another one), or
 *  - storage already holds a newer revision of the same save written by another tab.
 * Transient failures are retried (not quota errors).
 */
export function writeSave(d: SaveData, opts: { force?: boolean } = {}): Promise<SaveResult> {
  // snapshot now: later mutations of `d` must not leak into this write
  if (!d.saveId) d.saveId = newSaveId();
  const saveId = d.saveId;
  if (deletedIds.has(saveId)) return Promise.resolve({ ok: false, code: 'deleted', error: 'このデータは削除されています' });
  d.rev = (d.rev ?? 0) + 1;
  d.updatedAt = Date.now();
  d.version = SAVE_VERSION;
  let json: string;
  try { json = JSON.stringify(d); } catch (e) { return Promise.resolve({ ok: false, code: 'io', error: `データを変換できませんでした（${(e as Error).message}）` }); }
  const meta: SlotMeta = { slot: d.slot, updatedAt: d.updatedAt, summary: summarize(d), version: SAVE_VERSION, saveId, rev: d.rev, writer: TAB_ID };
  const rec: StoredRecord = { slot: d.slot, meta, json, checksum: checksum(json) };
  return enqueue(async () => {
    if (deletedIds.has(saveId)) return { ok: false, code: 'deleted', error: 'このデータは削除されています' } as SaveResult;
    let lastErr: { msg: string; code: SaveResult['code'] } = { msg: '', code: 'io' };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const b = await getBackend();
        const prev = await b.get('slots', String(rec.slot)).catch(() => undefined);
        if (!opts.force && prev?.meta?.saveId === saveId && (prev.meta.rev ?? 0) >= (rec.meta.rev ?? 0) && prev.meta.writer !== TAB_ID) {
          return { ok: false, code: 'conflict', error: '別のタブでこのデータがより新しく保存されています', backend: b.name };
        }
        if (prev && prev.checksum === checksum(prev.json)) {
          await b.put('backups', String(rec.slot), prev);
          await rotateGenerations(b, rec.slot, prev);
        }
        await b.put('slots', String(rec.slot), rec);
        const back = await b.get('slots', String(rec.slot));
        if (!back || back.checksum !== rec.checksum) { lastErr = { msg: '書き込みの検証に失敗しました', code: 'verify' }; await sleep(80 * (attempt + 1)); continue; }
        announce({ type: 'saved', slot: rec.slot, saveId, rev: rec.meta.rev });
        return { ok: true, backend: b.name } as SaveResult;
      } catch (e) {
        lastErr = errMessage(e);
        if (lastErr.code === 'quota') break;
        await sleep(120 * (attempt + 1));
      }
    }
    return { ok: false, error: lastErr.msg, code: lastErr.code } as SaveResult;
  });
}

async function rotateGenerations(b: Backend, slot: number, prev: StoredRecord): Promise<void> {
  const g0 = await b.get('backups', `${slot}#g0`).catch(() => undefined);
  if (g0 && Date.now() - (g0.meta?.updatedAt ?? 0) < GENERATION_INTERVAL_MS) return;
  for (let i = BACKUP_GENERATIONS - 1; i > 0; i--) {
    const older = await b.get('backups', `${slot}#g${i - 1}`).catch(() => undefined);
    if (older) await b.put('backups', `${slot}#g${i}`, older);
  }
  await b.put('backups', `${slot}#g0`, prev);
}

export interface LoadResult { data?: SaveData; recovered?: boolean; error?: string; fixes?: string[] }

function decode(r: StoredRecord | undefined): { data?: SaveData; error?: string; fixes: string[] } | null {
  if (!r || typeof r.json !== 'string') return null;
  if (checksum(r.json) !== r.checksum) return null;
  let raw: unknown;
  try { raw = JSON.parse(r.json); } catch { return null; }
  const res = loadSaveObject(raw);
  return res;
}

export async function readSave(slot: number): Promise<LoadResult> {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return { error: 'スロット番号が正しくありません' };
  const b = await getBackend();
  const main = await b.get('slots', String(slot)).catch(() => undefined);
  const d = decode(main);
  if (d?.data) { d.data.slot = slot; return { data: d.data, fixes: d.fixes }; }
  let newerVersionError: string | undefined = d?.error && d.error.includes('新しいバージョン') ? d.error : undefined;
  if (newerVersionError) return { error: newerVersionError };
  for (const key of [String(slot), ...Array.from({ length: BACKUP_GENERATIONS }, (_, i) => `${slot}#g${i}`)]) {
    const bak = await b.get('backups', key).catch(() => undefined);
    const d2 = decode(bak);
    if (d2?.data) {
      d2.data.slot = slot;
      return { data: d2.data, recovered: true, fixes: d2.fixes };
    }
    if (d2?.error?.includes('新しいバージョン')) newerVersionError = d2.error;
  }
  if (newerVersionError) return { error: newerVersionError };
  if (main) return { error: 'セーブデータが破損しており、バックアップからも復元できませんでした' };
  return {};
}

export interface BackupInfo { key: string; updatedAt: number; summary: string; ok: boolean }

/** list the stored backup generations of a slot (newest first) */
export async function listBackups(slot: number): Promise<BackupInfo[]> {
  const b = await getBackend();
  const out: BackupInfo[] = [];
  for (const key of [String(slot), ...Array.from({ length: BACKUP_GENERATIONS }, (_, i) => `${slot}#g${i}`)]) {
    const r = await b.get('backups', key).catch(() => undefined);
    if (!r) continue;
    out.push({ key, updatedAt: r.meta?.updatedAt ?? 0, summary: r.meta?.summary ?? '', ok: !!decode(r)?.data });
  }
  const seen = new Set<number>();
  return out.sort((a, b2) => b2.updatedAt - a.updatedAt).filter((x) => (seen.has(x.updatedAt) ? false : (seen.add(x.updatedAt), true)));
}

export async function readBackup(slot: number, key: string): Promise<LoadResult> {
  const b = await getBackend();
  const r = await b.get('backups', key).catch(() => undefined);
  const d = decode(r);
  if (!d?.data) return { error: d?.error ?? 'バックアップを読み込めませんでした' };
  d.data.slot = slot;
  return { data: d.data, fixes: d.fixes };
}

/**
 * Delete a slot (main copy and all backups). Queued behind pending writes, and the save's id is
 * remembered so a late autosave (this tab or another) can never bring it back.
 */
export function deleteSave(slot: number, saveId?: string): Promise<void> {
  return enqueue(async () => {
    const b = await getBackend();
    const cur = await b.get('slots', String(slot)).catch(() => undefined);
    const ids = new Set<string>();
    if (saveId) ids.add(saveId);
    if (cur?.meta?.saveId) ids.add(cur.meta.saveId);
    for (const id of ids) deletedIds.add(id);
    await b.del('slots', String(slot));
    await b.del('backups', String(slot));
    for (let i = 0; i < BACKUP_GENERATIONS; i++) await b.del('backups', `${slot}#g${i}`);
    for (const id of ids) announce({ type: 'deleted', slot, saveId: id });
    if (!ids.size) announce({ type: 'deleted', slot });
  });
}

/** true when this save id was deleted (by this tab or another tab) */
export function isDeleted(saveId: string | undefined): boolean {
  return !!saveId && deletedIds.has(saveId);
}

/** Storage usage estimate (bytes), when the browser supports it. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (e && typeof e.usage === 'number' && typeof e.quota === 'number') return { usage: e.usage, quota: e.quota };
  } catch { /* ignore */ }
  return null;
}

// ---------------- export / import ----------------
export function exportJSON(d: SaveData): string {
  const payload = JSON.stringify(d);
  return JSON.stringify({ app: APP_ID, version: SAVE_VERSION, exportedAt: new Date().toISOString(), checksum: checksum(payload), data: d });
}

/** Max accepted import size (protects against memory exhaustion from hostile files). */
export const MAX_IMPORT_BYTES = 40 * 1024 * 1024;

export function parseImport(text: string): { data?: SaveData; error?: string; fixes?: string[] } {
  if (typeof text !== 'string' || !text.trim()) return { error: 'ファイルが空です' };
  if (text.length > MAX_IMPORT_BYTES) return { error: 'ファイルが大きすぎます' };
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    return { error: 'JSONとして読み込めませんでした' };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { error: 'このゲームのバックアップファイルではありません' };
  const o = obj as { app?: unknown; checksum?: unknown; data?: unknown; version?: unknown };
  if (o.app !== APP_ID) return { error: 'このゲームのバックアップファイルではありません' };
  if (typeof o.version === 'number' && o.version > SAVE_VERSION) return { error: `新しいバージョン（形式${o.version}）のゲームで書き出されたファイルです。ページを再読み込みして最新版に更新してから読み込んでください` };
  if (!o.data || typeof o.data !== 'object') return { error: 'データの形式が正しくありません' };
  if (typeof o.checksum !== 'string') return { error: 'ファイルにチェックサムがありません（改ざん・破損の可能性があります）' };
  if (checksum(JSON.stringify(o.data)) !== o.checksum) return { error: 'ファイルが破損しています（チェックサム不一致）' };
  const r = loadSaveObject(o.data);
  if (!r.data) return { error: `データの形式が正しくありません：${r.error}` };
  // an imported file becomes a new, independent save
  r.data.saveId = newSaveId();
  r.data.rev = 0;
  return { data: r.data, fixes: r.fixes };
}

// ---------------- settings (small key-value) ----------------
export interface Settings {
  quality: 'auto' | 'low' | 'medium' | 'high' | 'ultra';
  masterVolume: number;
  sfxVolume: number;
  crowdVolume: number;
  voice: boolean;
  difficulty: 1 | 2 | 3 | 4 | 5;
  pitchSpeed: number; // 0.4 - 1.0 playback speed for pitches
  battingAssist: boolean;
  fieldingMode: 'auto' | 'manual';
  runningMode: 'auto' | 'manual';
  showLanding: boolean;
  skipCutscenes: boolean;
  camera: 'catcher' | 'tv';
  vibration: boolean;
  lastSlot: number;
  tutorialDone: boolean;
  /** touch: lift the finger to swing, or swing only with the button */
  touchSwing: 'release' | 'button';
  /** drag sensitivity 0.5 - 2 */
  touchSensitivity: number;
  /** mirror the on-screen controls (swing button on the left) */
  leftHanded: boolean;
  /** size multiplier of the big action buttons */
  buttonScale: number;
  /** batting / pitching by the CPU for the user's side */
  batMode: 'manual' | 'auto';
  pitchMode: 'manual' | 'auto';
  /** keyboard bindings (KeyboardEvent.key values, lower-case) */
  keys: KeyBindings;
  /** last time the user exported a backup (ms) */
  lastExportAt: number;
  /** backup reminder on the home screen is hidden until this time */
  backupSnoozeUntil: number;
  weather: 'auto' | 'clear' | 'cloudy' | 'rain';
  wind: boolean;
}

export interface KeyBindings { swing: string; up: string; down: string; left: string; right: string; meet: string; power: string; bunt: string; pause: string }
export const DEFAULT_KEYS: KeyBindings = { swing: ' ', up: 'w', down: 's', left: 'a', right: 'd', meet: 'z', power: 'x', bunt: 'c', pause: 'escape' };

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto', masterVolume: 0.8, sfxVolume: 0.9, crowdVolume: 0.6, voice: true, difficulty: 3, pitchSpeed: 0.7,
  battingAssist: true, fieldingMode: 'auto', runningMode: 'auto', showLanding: true, skipCutscenes: false, camera: 'catcher',
  vibration: true, lastSlot: 0, tutorialDone: false, touchSwing: 'release', touchSensitivity: 1, leftHanded: false, buttonScale: 1,
  batMode: 'manual', pitchMode: 'manual', keys: { ...DEFAULT_KEYS }, lastExportAt: 0, backupSnoozeUntil: 0, weather: 'auto', wind: true,
};

/** keep only known keys with valid values (settings live in localStorage and may be stale or tampered) */
export function sanitizeSettings(raw: unknown): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, keys: { ...DEFAULT_KEYS } };
  if (!raw || typeof raw !== 'object') return s;
  const r = raw as Record<string, unknown>;
  const pick = <K extends keyof Settings>(k: K, ok: (v: unknown) => boolean) => { if (ok(r[k])) (s as unknown as Record<string, unknown>)[k] = r[k]; };
  const oneOf = (...vals: unknown[]) => (v: unknown) => vals.includes(v);
  const range = (lo: number, hi: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const bool = (v: unknown) => typeof v === 'boolean';
  pick('quality', oneOf('auto', 'low', 'medium', 'high', 'ultra'));
  pick('masterVolume', range(0, 1)); pick('sfxVolume', range(0, 1)); pick('crowdVolume', range(0, 1));
  pick('voice', bool); pick('difficulty', oneOf(1, 2, 3, 4, 5)); pick('pitchSpeed', range(0.3, 1.2));
  pick('battingAssist', bool); pick('fieldingMode', oneOf('auto', 'manual')); pick('runningMode', oneOf('auto', 'manual'));
  pick('showLanding', bool); pick('skipCutscenes', bool); pick('camera', oneOf('catcher', 'tv')); pick('vibration', bool);
  pick('lastSlot', oneOf(0, 1, 2)); pick('tutorialDone', bool); pick('touchSwing', oneOf('release', 'button'));
  pick('touchSensitivity', range(0.5, 2)); pick('leftHanded', bool); pick('buttonScale', range(0.8, 1.5));
  pick('batMode', oneOf('manual', 'auto')); pick('pitchMode', oneOf('manual', 'auto')); pick('lastExportAt', range(0, 1e14)); pick('backupSnoozeUntil', range(0, 1e14));
  pick('weather', oneOf('auto', 'clear', 'cloudy', 'rain')); pick('wind', bool);
  if (r.keys && typeof r.keys === 'object') {
    for (const k of Object.keys(DEFAULT_KEYS) as (keyof KeyBindings)[]) {
      const v = (r.keys as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.length > 0 && v.length <= 12) s.keys[k] = v.toLowerCase();
    }
  }
  return s;
}

const SETTINGS_KEY = `${NS}:settings`;
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return sanitizeSettings(JSON.parse(raw));
  } catch { /* ignore */ }
  return sanitizeSettings(null);
}
export function saveSettings(s: Settings): boolean {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

/** Ask the browser to keep our storage (helps on Safari/iOS). */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch { /* ignore */ }
  return false;
}
