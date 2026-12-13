import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createLeague } from '../core/season';
import { type SaveData, type Settings, emptyRecords, loadSettings, readSave, saveSettings, writeSave, SAVE_VERSION, requestPersistence } from '../save/db';
import { audio } from '../game/audio';

export type SaveStatus = { state: 'idle' | 'pending' | 'saving' | 'saved' | 'error'; message?: string; at?: number };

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
  closeSlot: () => void;
  toast: (msg: string, kind?: 'info' | 'error' | 'success') => void;
  toasts: { id: number; msg: string; kind: string }[];
}

const GameCtx = createContext<Ctx | null>(null);

export function useGame(): Ctx {
  const c = useContext(GameCtx);
  if (!c) throw new Error('no game context');
  return c;
}

export function newSaveData(slot: number, userTemplate: number): SaveData {
  const league = createLeague({ userTemplate, gamesPerTeam: 30, innings: 9, dh: true, difficulty: 3, control: 'play' });
  return { version: SAVE_VERSION, slot, createdAt: Date.now(), updatedAt: Date.now(), playSeconds: 0, league, records: emptyRecords() };
}

export function GameProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<SaveData | null>(null);
  const [version, setVersion] = useState(0);
  const [settings, setSettingsState] = useState<Settings>(() => loadSettings());
  const [status, setStatus] = useState<SaveStatus>({ state: 'idle' });
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const dataRef = useRef<SaveData | null>(null);
  const timer = useRef<number | null>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const dirty = useRef(false);
  const sessionStart = useRef(Date.now());

  const toast = useCallback((msg: string, kind: 'info' | 'error' | 'success' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3200);
  }, []);

  const saveNow = useCallback(async (): Promise<boolean> => {
    const d = dataRef.current;
    if (!d) return true;
    if (saving.current) await saving.current;
    dirty.current = false;
    const now = Date.now();
    d.playSeconds += Math.round((now - sessionStart.current) / 1000);
    sessionStart.current = now;
    setStatus({ state: 'saving' });
    const p = writeSave(d).then((r) => {
      if (r.ok) setStatus(dirty.current ? { state: 'pending' } : { state: 'saved', at: Date.now() });
      else {
        setStatus({ state: 'error', message: r.error });
        toast(`保存に失敗しました：${r.error}。設定 → データ管理からバックアップを書き出してください。`, 'error');
        dirty.current = true;
      }
      return r.ok;
    });
    saving.current = p;
    const ok = await p;
    saving.current = null;
    return ok;
  }, [toast]);

  const mutate = useCallback((fn: (d: SaveData) => void, opts?: { immediate?: boolean }) => {
    const d = dataRef.current;
    if (!d) return;
    fn(d);
    dirty.current = true;
    setVersion((v) => v + 1);
    if (timer.current) clearTimeout(timer.current);
    if (opts?.immediate) void saveNow();
    else {
      setStatus((st) => (st.state === 'error' ? st : { state: 'pending' }));
      timer.current = window.setTimeout(() => void saveNow(), 600);
    }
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
    setData(r.data);
    setVersion((v) => v + 1);
    setSettings({ lastSlot: slot });
    sessionStart.current = Date.now();
    if (r.recovered) {
      toast('セーブデータの破損を検出したため、バックアップから復元しました', 'error');
      await saveNow();
    }
    return { ok: true, recovered: r.recovered };
  }, [saveNow, setSettings, toast]);

  const newGame = useCallback(async (slot: number, userTemplate: number) => {
    const d = newSaveData(slot, userTemplate);
    dataRef.current = d;
    setData(d);
    setVersion((v) => v + 1);
    setSettings({ lastSlot: slot });
    sessionStart.current = Date.now();
    await saveNow();
    void requestPersistence();
  }, [saveNow, setSettings]);

  const replaceData = useCallback(async (d: SaveData) => {
    dataRef.current = d;
    setData(d);
    setVersion((v) => v + 1);
    return saveNow();
  }, [saveNow]);

  const closeSlot = useCallback(() => {
    void saveNow();
    dataRef.current = null;
    setData(null);
  }, [saveNow]);

  // save when the page is hidden or closed
  useEffect(() => {
    const onHide = () => { if (document.hidden && dirty.current) void saveNow(); };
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
    data, version, slot: data?.slot ?? null, settings, status, setSettings, mutate, saveNow, loadSlot, newGame, replaceData, closeSlot, toast, toasts,
  }), [data, version, settings, status, setSettings, mutate, saveNow, loadSlot, newGame, replaceData, closeSlot, toast, toasts]);
  return <GameCtx.Provider value={value}>{children}</GameCtx.Provider>;
}
