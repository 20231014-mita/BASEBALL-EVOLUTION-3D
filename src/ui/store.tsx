import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createLeague } from '../core/season';
import { type SaveData, type Settings, emptyRecords, loadSettings, readSave, saveSettings, writeSave, SAVE_VERSION, requestPersistence, deleteSave, flushQueue, newSaveId, onSaveEvent, announce, isDeleted } from '../save/db';
import { audio } from '../game/audio';

export type SaveStatus = { state: 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'readonly'; message?: string; at?: number };

interface Ctx {
  data: SaveData | null;
  version: number;
  slot: number | null;
  settings: Settings;
  status: SaveStatus;
  setSettings: (s: Partial<Settings>) => void;
  mutate: (fn: (d: SaveData) => void, opts?: { immediate?: boolean }) => void;
  saveNow: () => Promise<boolean>;
  loadSlot: (slot: number) => Promise<{ ok: boolean; recovered?: boolean; error?: string; empty?: boolean }>;
  newGame: (slot: number, userTemplate: number) => Promise<void>;
  replaceData: (d: SaveData) => Promise<boolean>;
  closeSlot: () => Promise<boolean>;
  /** delete the open slot: no pending/late autosave can bring it back */
  deleteCurrentSlot: () => Promise<boolean>;
  /** save everything and wait until it is on disk; false if it failed */
  flushSave: () => Promise<boolean>;
  /** time of the last successful write */
  lastSavedAt: number | null;
  /** another tab owns / changed this slot: this tab stopped saving */
  readOnly: string | null;
  toast: (msg: string, kind?: 'info' | 'error' | 'success') => void;
  toasts: { id: number; msg: string; kind: string }[];
}

const GameCtx = createContext<Ctx | null>(null);

let globalFlush: (() => Promise<boolean>) | null = null;
/** Save everything and wait for the disk (usable outside React, e.g. before an update reload). */
export function flushAll(): Promise<boolean> {
  return globalFlush ? globalFlush() : flushQueue().then(() => true);
}

export function useGame(): Ctx {
  const c = useContext(GameCtx);
  if (!c) throw new Error('no game context');
  return c;
}

export function newSaveData(slot: number, userTemplate: number): SaveData {
  const league = createLeague({ userTemplate, gamesPerTeam: 30, innings: 9, dh: true, difficulty: 3, control: 'play' });
  return { version: SAVE_VERSION, slot, saveId: newSaveId(), rev: 0, createdAt: Date.now(), updatedAt: Date.now(), playSeconds: 0, league, records: emptyRecords(), ext: {} };
}

export function GameProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<SaveData | null>(null);
  const [version, setVersion] = useState(0);
  const [settings, setSettingsState] = useState<Settings>(() => loadSettings());
  const [status, setStatus] = useState<SaveStatus>({ state: 'idle' });
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const dataRef = useRef<SaveData | null>(null);
  const timer = useRef<number | null>(null);
  const dirty = useRef(false);
  const sessionStart = useRef(Date.now());

  const toast = useCallback((msg: string, kind: 'info' | 'error' | 'success' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3200);
  }, []);

  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [readOnly, setReadOnlyState] = useState<string | null>(null);
  const readOnlyRef = useRef<string | null>(null);
  const retryTimer = useRef<number | null>(null);
  const retries = useRef(0);
  const setReadOnly = (msg: string | null) => { readOnlyRef.current = msg; setReadOnlyState(msg); };

  const saveNow = useCallback(async (): Promise<boolean> => {
    const d = dataRef.current;
    if (!d) return true;
    if (readOnlyRef.current) { setStatus({ state: 'readonly', message: readOnlyRef.current }); return false; }
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    dirty.current = false;
    const now = Date.now();
    d.playSeconds += Math.round((now - sessionStart.current) / 1000);
    sessionStart.current = now;
    setStatus({ state: 'saving' });
    const r = await writeSave(d);
    if (dataRef.current !== d) return r.ok; // slot was closed / replaced meanwhile
    if (r.ok) {
      retries.current = 0;
      const at = Date.now();
      setLastSavedAt(at);
      setStatus(dirty.current ? { state: 'pending' } : { state: 'saved', at });
      return true;
    }
    if (r.code === 'deleted') {
      // deleted elsewhere: never write it again
      dataRef.current = null;
      setData(null);
      setStatus({ state: 'idle' });
      toast('このセーブデータは削除されました', 'info');
      return false;
    }
    if (r.code === 'conflict') {
      setReadOnly('別のタブでこのデータが更新されたため、このタブでの保存を停止しました。再読み込みすると最新のデータで続きから遊べます。');
      setStatus({ state: 'readonly', message: readOnlyRef.current ?? '' });
      return false;
    }
    dirty.current = true;
    setStatus({ state: 'error', message: r.error });
    if (retries.current < 3) {
      // transient failures: retry with backoff (quota errors need the user to free space)
      const delay = r.code === 'quota' ? 15000 : 2000 * 2 ** retries.current;
      retries.current++;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = window.setTimeout(() => { if (dirty.current) void saveNow(); }, delay);
    }
    toast(`保存に失敗しました：${r.error}。自動で再試行します。続く場合は「設定 → データ管理」からバックアップを書き出してください。`, 'error');
    return false;
  }, [toast]);

  const mutate = useCallback((fn: (d: SaveData) => void, opts?: { immediate?: boolean }) => {
    const d = dataRef.current;
    if (!d) return;
    fn(d);
    dirty.current = true;
    setVersion((v) => v + 1);
    if (readOnlyRef.current) { setStatus({ state: 'readonly', message: readOnlyRef.current }); return; }
    if (timer.current) clearTimeout(timer.current);
    if (opts?.immediate) void saveNow();
    else {
      setStatus((st) => (st.state === 'error' ? st : { state: 'pending' }));
      timer.current = window.setTimeout(() => void saveNow(), 600);
    }
  }, [saveNow]);

  const flushSave = useCallback(async (): Promise<boolean> => {
    let ok = true;
    if (dataRef.current && (dirty.current || timer.current)) ok = await saveNow();
    await flushQueue();
    return ok && !dirty.current;
  }, [saveNow]);

  const setSettings = useCallback((s: Partial<Settings>) => {
    setSettingsState((prev) => {
      const next = { ...prev, ...s };
      if (!saveSettings(next)) toast('設定の保存に失敗しました', 'error');
      audio.setVolumes(next.masterVolume, next.sfxVolume, next.crowdVolume, next.voice);
      return next;
    });
  }, [toast]);

  const loadSlot = useCallback(async (slot: number) => {
    const r = await readSave(slot);
    if (r.error) return { ok: false, error: r.error };
    if (!r.data) return { ok: false, empty: true };
    dataRef.current = r.data;
    setReadOnly(null);
    setData(r.data);
    setVersion((v) => v + 1);
    setSettings({ lastSlot: slot });
    sessionStart.current = Date.now();
    announce({ type: 'opened', slot, saveId: r.data.saveId });
    if (r.fixes?.length) console.warn('[BE3D] save repaired:', r.fixes);
    if (r.recovered) {
      toast('セーブデータの破損を検出したため、バックアップから復元しました', 'error');
      await saveNow();
    }
    return { ok: true, recovered: r.recovered };
  }, [saveNow, setSettings, toast]);

  const newGame = useCallback(async (slot: number, userTemplate: number) => {
    const d = newSaveData(slot, userTemplate);
    dataRef.current = d;
    setReadOnly(null);
    announce({ type: 'opened', slot, saveId: d.saveId });
    setData(d);
    setVersion((v) => v + 1);
    setSettings({ lastSlot: slot });
    sessionStart.current = Date.now();
    await saveNow();
    void requestPersistence();
  }, [saveNow, setSettings]);

  const replaceData = useCallback(async (d: SaveData) => {
    if (!d.saveId || isDeleted(d.saveId)) d.saveId = newSaveId();
    dataRef.current = d;
    setReadOnly(null);
    announce({ type: 'opened', slot: d.slot, saveId: d.saveId });
    setData(d);
    setVersion((v) => v + 1);
    return saveNow();
  }, [saveNow]);

  const closeSlot = useCallback(async () => {
    const ok = await flushSave();
    if (!ok && dataRef.current && !readOnlyRef.current) {
      toast('保存できなかったため、タイトルに戻るのを中止しました。もう一度お試しいただくか、バックアップを書き出してください。', 'error');
      return false;
    }
    if (timer.current) clearTimeout(timer.current);
    dataRef.current = null;
    dirty.current = false;
    setReadOnly(null);
    setData(null);
    setStatus({ state: 'idle' });
    return true;
  }, [flushSave, toast]);

  const deleteCurrentSlot = useCallback(async () => {
    const d = dataRef.current;
    if (!d) return false;
    // stop every pending autosave first, then delete (queued behind in-flight writes)
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (retryTimer.current) { clearTimeout(retryTimer.current); retryTimer.current = null; }
    dirty.current = false;
    dataRef.current = null;
    try {
      await deleteSave(d.slot, d.saveId);
    } catch {
      dataRef.current = d;
      toast('削除に失敗しました', 'error');
      return false;
    }
    setReadOnly(null);
    setData(null);
    setStatus({ state: 'idle' });
    return true;
  }, [toast]);

  useEffect(() => { globalFlush = flushSave; return () => { globalFlush = null; }; }, [flushSave]);

  // other tabs: deleted / newer save / same slot opened
  useEffect(() => onSaveEvent((e) => {
    const d = dataRef.current;
    if (!d || e.slot !== d.slot) return;
    if (e.type === 'deleted' && (!e.saveId || e.saveId === d.saveId)) {
      if (timer.current) clearTimeout(timer.current);
      dirty.current = false;
      dataRef.current = null;
      setData(null);
      setStatus({ state: 'idle' });
      toast('このセーブデータは別のタブで削除されました', 'info');
    } else if ((e.type === 'saved' && e.saveId === d.saveId && (e.rev ?? 0) > (d.rev ?? 0)) || (e.type === 'opened' && e.saveId === d.saveId)) {
      setReadOnly(e.type === 'opened'
        ? '同じセーブデータが別のタブで開かれたため、このタブでの保存を停止しました（データの上書きを防ぐため）。このタブで続ける場合は再読み込みしてください。'
        : '別のタブでこのデータが更新されたため、このタブでの保存を停止しました。再読み込みすると最新のデータで続きから遊べます。');
      setStatus({ state: 'readonly', message: readOnlyRef.current ?? '' });
    }
  }), [toast]);

  // save when the page is hidden or closed
  useEffect(() => {
    const onHide = () => { if (document.hidden && dirty.current) void saveNow(); };
    // NOTE: pagehide/beforeunload cannot wait for IndexedDB; flows that reload on purpose use flushSave() first
    const onPageHide = () => { if (dirty.current) void saveNow(); };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) { void saveNow(); e.preventDefault(); }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [saveNow]);

  useEffect(() => { audio.setVolumes(settings.masterVolume, settings.sfxVolume, settings.crowdVolume, settings.voice); }, []); // eslint-disable-line

  const value = useMemo<Ctx>(() => ({
    data, version, slot: data?.slot ?? null, settings, status, setSettings, mutate, saveNow, loadSlot, newGame, replaceData, closeSlot, deleteCurrentSlot, flushSave, lastSavedAt, readOnly, toast, toasts,
  }), [data, version, settings, status, setSettings, mutate, saveNow, loadSlot, newGame, replaceData, closeSlot, deleteCurrentSlot, flushSave, lastSavedAt, readOnly, toast, toasts]);
  return <GameCtx.Provider value={value}>{children}</GameCtx.Provider>;
}
