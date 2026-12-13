import { useEffect, useRef, useState } from 'react';
import { useGame } from '../store';
import { Confirm, TopBar, downloadText } from '../common';
import { exportJSON, getBackend, parseImport, listBackups, readBackup, DEFAULT_KEYS, type BackupInfo, type KeyBindings, type SaveData, type Settings } from '../../save/db';
import { keyLabel } from '../touch';
import { DIFFICULTY_LABEL, type Difficulty } from '../../core/types';
import { detectQuality } from '../../game/view';
import { audio } from '../../game/audio';

export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const { settings, setSettings, data, saveNow, status, replaceData, deleteCurrentSlot, toast, slot } = useGame();
  const [backend, setBackend] = useState('');
  const [usage, setUsage] = useState<string>('');
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [confirmImport, setConfirmImport] = useState<SaveData | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [restore, setRestore] = useState<BackupInfo | null>(null);
  const [bindKey, setBindKey] = useState<keyof KeyBindings | null>(null);
  useEffect(() => { if (slot !== null) listBackups(slot).then(setBackups).catch(() => setBackups([])); }, [slot, status.at]);
  useEffect(() => {
    if (!bindKey) return;
    const on = (e: KeyboardEvent) => {
      e.preventDefault();
      const k = e.key.toLowerCase();
      if (k === 'escape' && bindKey !== 'pause') { setBindKey(null); return; }
      const clash = (Object.keys(settings.keys) as (keyof KeyBindings)[]).find((x) => x !== bindKey && settings.keys[x] === k);
      const keys = { ...settings.keys, [bindKey]: k };
      if (clash) keys[clash] = settings.keys[bindKey]; // swap to keep every action reachable
      setSettings({ keys });
      setBindKey(null);
    };
    window.addEventListener('keydown', on, { once: true });
    return () => window.removeEventListener('keydown', on);
  }, [bindKey, settings.keys, setSettings]);
  const preset = (p: 'beginner' | 'standard' | 'expert') => {
    if (p === 'beginner') setSettings({ battingAssist: true, touchSwing: 'release', fieldingMode: 'auto', runningMode: 'auto', pitchSpeed: 0.6, difficulty: 2, showLanding: true, touchSensitivity: 0.9 });
    if (p === 'standard') setSettings({ battingAssist: true, touchSwing: 'release', fieldingMode: 'auto', runningMode: 'auto', pitchSpeed: 0.75, difficulty: 3, showLanding: true, touchSensitivity: 1 });
    if (p === 'expert') setSettings({ battingAssist: false, touchSwing: 'button', fieldingMode: 'manual', runningMode: 'manual', pitchSpeed: 0.95, difficulty: 4, showLanding: false, touchSensitivity: 1.2 });
    toast(`操作を「${{ beginner: '初心者', standard: '中級者', expert: '上級者' }[p]}向け」に設定しました`, 'success');
  };

  useEffect(() => {
    getBackend().then((b) => setBackend(b.name)).catch(() => setBackend('利用不可'));
    navigator.storage?.estimate?.().then((e) => {
      if (e.usage !== undefined) setUsage(`${(e.usage / 1024 / 1024).toFixed(1)}MB 使用中${e.quota ? ` / 上限 約${Math.round(e.quota / 1024 / 1024)}MB` : ''}`);
    }).catch(() => {});
    navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
  }, []);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings({ [k]: v } as Partial<Settings>);
  const Toggle = ({ k, label }: { k: 'voice' | 'battingAssist' | 'showLanding' | 'skipCutscenes' | 'vibration'; label: string }) => (
    <label className="row small-t" style={{ marginTop: 6 }}><input type="checkbox" checked={settings[k]} onChange={(e) => set(k, e.target.checked)} data-testid={`set-${k}`} /> {label}</label>
  );
  const Vol = ({ k, label }: { k: 'masterVolume' | 'sfxVolume' | 'crowdVolume'; label: string }) => (
    <label className="f" style={{ marginTop: 6 }}>{label} {Math.round(settings[k] * 100)}%
      <input type="range" min={0} max={1} step={0.05} value={settings[k]} onChange={(e) => set(k, Number(e.target.value))} data-testid={`set-${k}`} />
    </label>
  );

  return (
    <div className="screen">
      <TopBar title="設定" onBack={onBack} />
      <div className="scroll">
        <div className="grid2">
          <div className="panel">
            <h2>グラフィック</h2>
            <div className="row">{(['auto', 'low', 'medium', 'high', 'ultra'] as Settings['quality'][]).map((q) => (
              <button key={q} className={`btn small ${settings.quality === q ? 'gold' : 'ghost'}`} onClick={() => set('quality', q)} data-testid={`quality-${q}`}>{{ auto: '自動', low: '低', medium: '中', high: '高', ultra: '最高' }[q]}</button>
            ))}</div>
            <p className="muted small-t">自動：端末性能から選択（この端末の推奨：{{ low: '低', medium: '中', high: '高', ultra: '最高' }[detectQuality()]}）。試合中にフレームレートが低下すると自動で画質を下げます。</p>
            <p className="muted small-t">すぐ反映：描画解像度・影（有無と解像度）・観客数・大型ビジョンの映像・選手モデルの詳細表示距離。<b>次の試合から反映</b>（再起動が必要）：アンチエイリアス・フィールドのテクスチャ解像度。</p>
            <div className="f" style={{ marginTop: 8 }}>カメラ</div>
            <div className="row">
              <button className={`btn small ${settings.camera === 'catcher' ? 'gold' : 'ghost'}`} onClick={() => set('camera', 'catcher')}>バックネット視点</button>
              <button className={`btn small ${settings.camera === 'tv' ? 'gold' : 'ghost'}`} onClick={() => set('camera', 'tv')}>センター（中継）視点</button>
            </div>
            <Toggle k="skipCutscenes" label="演出を短縮（試合前演出のスキップ・プレー倍速）" />
            <div className="f" style={{ marginTop: 8 }}>天候（次の試合から）</div>
            <div className="row">{(['auto', 'clear', 'cloudy', 'rain'] as Settings['weather'][]).map((w) => (
              <button key={w} className={`btn small ${settings.weather === w ? 'gold' : 'ghost'}`} onClick={() => set('weather', w)} data-testid={`weather-${w}`}>{{ auto: '自動（試合ごとに変化）', clear: '晴れ', cloudy: 'くもり', rain: '雨' }[w]}</button>
            ))}</div>
            <label className="row small-t" style={{ marginTop: 6 }}><input type="checkbox" checked={settings.wind} onChange={(e) => set('wind', e.target.checked)} data-testid="set-wind" /> 風の影響（打球が風に流される。ドームは常に無風）</label>
            <p className="muted small-t">雨の日はグラウンドがぬれて打球が弾みにくく、転がりにくくなります。</p>
          </div>
          <div className="panel">
            <h2>サウンド</h2>
            <Vol k="masterVolume" label="全体音量" />
            <Vol k="sfxVolume" label="効果音" />
            <Vol k="crowdVolume" label="歓声" />
            <Toggle k="voice" label="審判コール・場内アナウンス（音声合成）" />
            <button className="btn small ghost" style={{ marginTop: 8 }} onClick={() => { audio.unlock(); audio.bat(0.9); setTimeout(() => audio.umpire('strike'), 300); }}>テスト再生</button>
          </div>
          <div className="panel">
            <h2>操作・難易度</h2>
            <div className="f">CPUの強さ（新規の試合の初期値）</div>
            <div className="row">{([1, 2, 3, 4, 5] as Difficulty[]).map((n) => <button key={n} className={`btn small ${settings.difficulty === n ? 'gold' : 'ghost'}`} onClick={() => set('difficulty', n)} data-testid={`diff-${n}`}>{DIFFICULTY_LABEL[n]}</button>)}</div>
            <label className="f" style={{ marginTop: 8 }}>投球スピード（表示速度） {Math.round(settings.pitchSpeed * 100)}%
              <input type="range" min={0.4} max={1} step={0.05} value={settings.pitchSpeed} onChange={(e) => set('pitchSpeed', Number(e.target.value))} /></label>
            <Toggle k="battingAssist" label="打撃アシスト（カーソルがボールに少し寄る）" />
            <Toggle k="showLanding" label="落下地点マーカーを表示" />
            <Toggle k="vibration" label="振動（対応端末のみ）" />
            <div className="f" style={{ marginTop: 8 }}>守備</div>
            <div className="row">
              <button className={`btn small ${settings.fieldingMode === 'auto' ? 'gold' : 'ghost'}`} onClick={() => set('fieldingMode', 'auto')}>オート</button>
              <button className={`btn small ${settings.fieldingMode === 'manual' ? 'gold' : 'ghost'}`} onClick={() => set('fieldingMode', 'manual')}>手動（送球先を選ぶ）</button>
            </div>
            <div className="f" style={{ marginTop: 8 }}>走塁</div>
            <div className="row">
              <button className={`btn small ${settings.runningMode === 'auto' ? 'gold' : 'ghost'}`} onClick={() => set('runningMode', 'auto')}>オート</button>
              <button className={`btn small ${settings.runningMode === 'manual' ? 'gold' : 'ghost'}`} onClick={() => set('runningMode', 'manual')}>手動（進塁を判断）</button>
            </div>
            <label className="row small-t" style={{ marginTop: 8 }}><input type="checkbox" checked={!settings.tutorialDone} onChange={(e) => set('tutorialDone', !e.target.checked)} /> 練習モードでチュートリアルを最初に表示</label>
          </div>
          <div className="panel" data-testid="controls-panel">
            <h2>操作設定</h2>
            <div className="f">おすすめ設定</div>
            <div className="row">
              <button className="btn small" onClick={() => preset('beginner')} data-testid="preset-beginner">初心者向け</button>
              <button className="btn small" onClick={() => preset('standard')} data-testid="preset-standard">中級者向け</button>
              <button className="btn small" onClick={() => preset('expert')} data-testid="preset-expert">上級者向け</button>
            </div>
            <div className="f" style={{ marginTop: 8 }}>自分の打撃 / 投球</div>
            <div className="row">
              <button className={`btn small ${settings.batMode === 'manual' ? 'gold' : 'ghost'}`} onClick={() => set('batMode', 'manual')}>打撃：手動</button>
              <button className={`btn small ${settings.batMode === 'auto' ? 'gold' : 'ghost'}`} onClick={() => set('batMode', 'auto')} data-testid="batmode-auto">打撃：オート</button>
              <button className={`btn small ${settings.pitchMode === 'manual' ? 'gold' : 'ghost'}`} onClick={() => set('pitchMode', 'manual')}>投球：手動</button>
              <button className={`btn small ${settings.pitchMode === 'auto' ? 'gold' : 'ghost'}`} onClick={() => set('pitchMode', 'auto')} data-testid="pitchmode-auto">投球：オート</button>
            </div>
            <p className="muted small-t">オートにするとCPUと同じ判断で打撃・投球し、采配（代打・継投・盗塁など）だけを行えます。守備・走塁は「操作・難易度」で切り替えます。</p>
            <div className="f" style={{ marginTop: 8 }}>スマホ・タブレットのスイング</div>
            <div className="row">
              <button className={`btn small ${settings.touchSwing === 'release' ? 'gold' : 'ghost'}`} onClick={() => set('touchSwing', 'release')} data-testid="touch-release">指を離してスイング</button>
              <button className={`btn small ${settings.touchSwing === 'button' ? 'gold' : 'ghost'}`} onClick={() => set('touchSwing', 'button')} data-testid="touch-button">ボタンでスイング（移動と分離）</button>
            </div>
            <label className="f" style={{ marginTop: 6 }}>カーソル感度 {Math.round(settings.touchSensitivity * 100)}%
              <input type="range" min={0.5} max={2} step={0.05} value={settings.touchSensitivity} onChange={(e) => set('touchSensitivity', Number(e.target.value))} data-testid="set-sensitivity" /></label>
            <label className="f" style={{ marginTop: 6 }}>ボタンの大きさ {Math.round(settings.buttonScale * 100)}%
              <input type="range" min={0.8} max={1.5} step={0.05} value={settings.buttonScale} onChange={(e) => set('buttonScale', Number(e.target.value))} /></label>
            <label className="row small-t" style={{ marginTop: 6 }}><input type="checkbox" checked={settings.leftHanded} onChange={(e) => set('leftHanded', e.target.checked)} data-testid="set-lefty" /> 左利き用レイアウト（スイングボタンを左側に）</label>
            <div className="f" style={{ marginTop: 8 }}>キー割り当て（PC）</div>
            <div className="keygrid">
              {(Object.keys(DEFAULT_KEYS) as (keyof KeyBindings)[]).map((k) => (
                <button key={k} className={`btn small ${bindKey === k ? 'gold' : 'ghost'}`} onClick={() => setBindKey(k)} data-testid={`bind-${k}`}>
                  {{ swing: 'スイング/投球', up: '上', down: '下', left: '左', right: '右', meet: 'ミート', power: '強振', bunt: 'バント', pause: 'ポーズ' }[k]}：{bindKey === k ? 'キーを押す…' : keyLabel(settings.keys[k])}
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn small ghost" onClick={() => setSettings({ keys: { ...DEFAULT_KEYS } })}>キー割り当てを初期化</button>
              {document.fullscreenEnabled && <button className="btn small ghost" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => toast('全画面にできませんでした', 'error')); }}>全画面表示の切替</button>}
            </div>
            <p className="muted small-t">ゲームパッド（標準配置）：左スティック/十字キーで移動、A=スイング・投球、X=ミート、Y=強振、B=バント、START=ポーズ。矢印キーとEnterは常に使えます。</p>
          </div>
          <div className="panel">
            <h2>操作方法</h2>
            <div className="small-t">
              <p><b>PC：</b>マウス移動でミートカーソル／投球コース、クリックかスペースでスイング・投球。矢印キー/WASDでも移動。Z=ミート X=強振 C=バント、1〜9で球種選択、Escでポーズ。</p>
              <p><b>スマホ・タブレット：</b>画面をドラッグしてバット（カーソル）を移動し、指を離すとスイング（設定で「ボタンでスイング」に変更可）。右下のボタンでもスイング・投球できます。2本目の指の操作は無視されます。縦・横どちらの向きでも遊べます。</p>
            </div>
          </div>
        </div>
        <div className="panel" data-testid="data-panel">
          <h2>データ管理</h2>
          <p className="small-t">保存先：<b>{backend || '確認中…'}</b>（このブラウザ内）　スロット {slot !== null ? slot + 1 : '-'}　状態：<b data-testid="settings-save-state">{status.state === 'saved' ? '保存済み' : status.state === 'saving' || status.state === 'pending' ? '保存中' : status.state === 'error' ? `保存失敗：${status.message ?? ''}` : '待機中'}</b>{status.at ? `（${new Date(status.at).toLocaleTimeString('ja-JP')}）` : ''}</p>
          {usage && <p className="muted small-t">ストレージ：{usage}{persisted !== null && `　永続化：${persisted ? '有効' : '未許可（ブラウザが容量不足時に消去する可能性があります）'}`}</p>}
          <p className="muted small-t">自動保存：試合終了時・育成時・設定変更時・試合中の各イニング開始時・アプリを閉じる時。ブラウザの履歴/サイトデータを消去すると保存データも消えるため、定期的なバックアップをおすすめします。</p>
          <div className="row">
            <button className="btn" onClick={async () => { const ok = await saveNow(); toast(ok ? '保存しました' : '保存に失敗しました', ok ? 'success' : 'error'); }} data-testid="save-now">今すぐ保存</button>
            <button className="btn" disabled={!data} onClick={() => { if (!data) return; downloadText(`be3d-slot${data.slot + 1}-${new Date().toISOString().slice(0, 10)}.json`, exportJSON(data)); set('lastExportAt', Date.now()); toast('バックアップファイルを書き出しました', 'success'); }} data-testid="export">バックアップを書き出す（JSON）</button>
            <button className="btn" onClick={() => fileRef.current?.click()} data-testid="import">バックアップを読み込む</button>
            <button className="btn red" disabled={!data} onClick={() => setConfirmDelete(true)} data-testid="delete-slot">このスロットを削除</button>
          </div>
          {backups.length > 0 && (
            <div style={{ marginTop: 10 }} data-testid="backup-list">
              <div className="f">自動バックアップ（このブラウザ内・最大{backups.length}世代）</div>
              {backups.map((b) => (
                <div key={b.key} className="row small-t" style={{ marginTop: 4 }}>
                  <span className="grow">{new Date(b.updatedAt).toLocaleString('ja-JP')}　{b.summary}{b.ok ? '' : '（破損）'}</span>
                  <button className="btn small ghost" disabled={!b.ok} onClick={() => setRestore(b)} data-testid="restore-backup">この時点に戻す</button>
                </div>
              ))}
            </div>
          )}
          <p className="muted small-t">最後にファイルへ書き出した日時：{settings.lastExportAt ? new Date(settings.lastExportAt).toLocaleString('ja-JP') : 'なし'}</p>
          <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} data-testid="import-file" onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const p = parseImport(await f.text());
            if (p.error || !p.data) { toast(p.error ?? '読み込みに失敗しました', 'error'); return; }
            setConfirmImport(p.data);
          }} />
        </div>
        <p className="muted small-t center">BASEBALL EVOLUTION 3D — 登場するチーム・選手・球場はすべて架空のものです。</p>
      </div>
      {confirmImport && <Confirm danger title="バックアップの読み込み" message={`現在のスロット${(slot ?? 0) + 1}のデータを、読み込んだバックアップ（${new Date(confirmImport.updatedAt).toLocaleString('ja-JP')} 保存）で上書きします。よろしいですか？`}
        onNo={() => setConfirmImport(null)} onYes={async () => {
          const d = confirmImport; setConfirmImport(null);
          d.slot = slot ?? 0;
          const ok = await replaceData(d);
          toast(ok ? 'バックアップを読み込みました' : '保存に失敗しました。容量を確認してください', ok ? 'success' : 'error');
        }} />}
      {restore && <Confirm danger title="バックアップから復元" yesLabel="復元する" message={`現在のスロット${(slot ?? 0) + 1}を ${new Date(restore.updatedAt).toLocaleString('ja-JP')} の状態に戻します。現在の内容は自動バックアップに残ります。よろしいですか？`}
        onNo={() => setRestore(null)} onYes={async () => {
          const b = restore; setRestore(null);
          const r = await readBackup(slot ?? 0, b.key);
          if (!r.data) { toast(r.error ?? '復元に失敗しました', 'error'); return; }
          r.data.saveId = data?.saveId; r.data.rev = data?.rev;
          const ok = await replaceData(r.data);
          toast(ok ? 'バックアップから復元しました' : '保存に失敗しました', ok ? 'success' : 'error');
        }} />}
      {confirmDelete && <Confirm danger title="セーブデータの削除" yesLabel="削除する" message={`スロット${(slot ?? 0) + 1}のデータ（チーム・成績・育成選手）を完全に削除します。この操作は取り消せません。必要ならば先にバックアップを書き出してください。`}
        onNo={() => setConfirmDelete(false)} onYes={async () => {
          setConfirmDelete(false);
          if (await deleteCurrentSlot()) toast('削除しました');
        }} />}
    </div>
  );
}
