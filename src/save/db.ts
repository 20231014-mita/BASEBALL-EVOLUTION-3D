// Persistence layer: IndexedDB (primary) with localStorage fallback.
// Every write stores a checksum and keeps the previous good copy as a backup,
// so a corrupted/partial write can be recovered.
import type { League } from '../core/season';
import type { MatchState } from '../core/match';
import type { TrainingSession } from '../core/training';

export const SAVE_VERSION = 2;
export const APP_ID = 'BASEBALL_EVOLUTION_3D';
const DB_NAME = 'be3d';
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
  createdAt: number;
  updatedAt: number;
  playSeconds: number;
  league: League; // main world: teams/players (also used for exhibition and team edit)
  career?: League;
  training?: TrainingSession;
  records: Records;
  suspended?: SuspendedMatch;
}

export interface SlotMeta { slot: number; updatedAt: number; summary: string; version: number }

interface StoredRecord { slot: number; meta: SlotMeta; json: string; checksum: string }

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

/** Upgrade old save formats. */
export function migrate(d: Record<string, unknown>): SaveData {
  const data = d as unknown as SaveData;
  let v = (data.version as number) ?? 1;
  if (v < 2) {
    // v1 had no records / playSeconds
    data.records = { ...emptyRecords(), ...(data.records ?? {}) };
    data.playSeconds = data.playSeconds ?? 0;
    v = 2;
  }
  data.records = { ...emptyRecords(), ...data.records };
  data.version = SAVE_VERSION;
  return data;
}

export function validateSave(d: unknown): d is SaveData {
  if (!d || typeof d !== 'object') return false;
  const x = d as SaveData;
  return !!x.league && Array.isArray(x.league.teams) && x.league.teams.length >= 2 && typeof x.league.players === 'object';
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
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['slots', 'backups', 'kv']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
    req.onsuccess = () => {
      const db = req.result;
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
  const key = (s: string, k: string) => `be3d:${s}:${k}`;
  return {
    name: 'localStorage',
    async get(s, k) { const v = localStorage.getItem(key(s, k)); return v ? JSON.parse(v) : undefined; },
    async put(s, k, v) { localStorage.setItem(key(s, k), JSON.stringify(v)); },
    async del(s, k) { localStorage.removeItem(key(s, k)); },
    async keys(s) {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k.startsWith(`be3d:${s}:`)) out.push(k.slice(`be3d:${s}:`.length));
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
}

export const SLOT_COUNT = 3;

export async function listSlots(): Promise<(SlotMeta | null)[]> {
  const b = await getBackend();
  const out: (SlotMeta | null)[] = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const r = await b.get('slots', String(i)).catch(() => undefined);
    out.push(r?.meta ?? null);
  }
  return out;
}

export interface SaveResult { ok: boolean; error?: string; backend?: string }

export async function writeSave(d: SaveData): Promise<SaveResult> {
  try {
    const b = await getBackend();
    d.updatedAt = Date.now();
    d.version = SAVE_VERSION;
    const json = JSON.stringify(d);
    const rec: StoredRecord = { slot: d.slot, meta: { slot: d.slot, updatedAt: d.updatedAt, summary: summarize(d), version: SAVE_VERSION }, json, checksum: checksum(json) };
    // keep the previous good copy as backup
    const prev = await b.get('slots', String(d.slot)).catch(() => undefined);
    if (prev && prev.checksum === checksum(prev.json)) await b.put('backups', String(d.slot), prev);
    await b.put('slots', String(d.slot), rec);
    // verify
    const back = await b.get('slots', String(d.slot));
    if (!back || back.checksum !== rec.checksum) return { ok: false, error: '書き込みの検証に失敗しました', backend: b.name };
    return { ok: true, backend: b.name };
  } catch (e) {
    const msg = (e as Error)?.name === 'QuotaExceededError' ? 'ストレージの空き容量が不足しています' : `保存に失敗しました（${(e as Error)?.message ?? e}）`;
    return { ok: false, error: msg };
  }
}

export interface LoadResult { data?: SaveData; recovered?: boolean; error?: string }

export async function readSave(slot: number): Promise<LoadResult> {
  const b = await getBackend();
  const tryRec = (r: StoredRecord | undefined): SaveData | null => {
    if (!r) return null;
    if (checksum(r.json) !== r.checksum) return null;
    try {
      const d = JSON.parse(r.json);
      if (!validateSave(d)) return null;
      return migrate(d as unknown as Record<string, unknown>);
    } catch {
      return null;
    }
  };
  const main = await b.get('slots', String(slot)).catch(() => undefined);
  const d = tryRec(main);
  if (d) return { data: d };
  const bak = await b.get('backups', String(slot)).catch(() => undefined);
  const d2 = tryRec(bak);
  if (d2) {
    d2.slot = slot;
    return { data: d2, recovered: true };
  }
  if (main) return { error: 'セーブデータが破損しており、バックアップからも復元できませんでした' };
  return {};
}

export async function deleteSave(slot: number): Promise<void> {
  const b = await getBackend();
  await b.del('slots', String(slot));
  await b.del('backups', String(slot));
}

// ---------------- export / import ----------------
export function exportJSON(d: SaveData): string {
  const payload = JSON.stringify(d);
  return JSON.stringify({ app: APP_ID, version: SAVE_VERSION, exportedAt: new Date().toISOString(), checksum: checksum(payload), data: d });
}

export function parseImport(text: string): { data?: SaveData; error?: string } {
  let obj: { app?: string; checksum?: string; data?: unknown };
  try {
    obj = JSON.parse(text);
  } catch {
    return { error: 'JSONとして読み込めませんでした' };
  }
  if (obj.app !== APP_ID) return { error: 'このゲームのバックアップファイルではありません' };
  if (!validateSave(obj.data)) return { error: 'データの形式が正しくありません' };
  if (obj.checksum && checksum(JSON.stringify(obj.data)) !== obj.checksum) return { error: 'ファイルが破損しています（チェックサム不一致）' };
  return { data: migrate(obj.data as unknown as Record<string, unknown>) };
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
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto', masterVolume: 0.8, sfxVolume: 0.9, crowdVolume: 0.6, voice: true, difficulty: 3, pitchSpeed: 0.7,
  battingAssist: true, fieldingMode: 'auto', runningMode: 'auto', showLanding: true, skipCutscenes: false, camera: 'catcher',
  vibration: true, lastSlot: 0, tutorialDone: false,
};

const SETTINGS_KEY = 'be3d:settings';
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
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
