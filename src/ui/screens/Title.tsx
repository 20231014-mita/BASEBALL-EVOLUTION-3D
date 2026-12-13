import { useEffect, useRef, useState } from 'react';
import { useGame } from '../store';
import { Confirm, Logo, Modal } from '../common';
import { TEAM_TEMPLATES } from '../../core/generate';
import { CHANNEL, listSlots, deleteSave, parseImport, type SaveData, type SlotMeta } from '../../save/db';
import { audio } from '../../game/audio';

export function TitleScreen() {
  const { loadSlot, newGame, replaceData, toast } = useGame();
  const [slots, setSlots] = useState<(SlotMeta | null)[] | null>(null);
  const [pickTeam, setPickTeam] = useState<number | null>(null);
  const [del, setDel] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState<SaveData | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const importSlot = useRef(0);
  const refresh = () => listSlots().then(setSlots).catch(() => setSlots([null, null, null]));
  useEffect(() => { void refresh(); }, []);

  const open = async (i: number) => {
    audio.unlock();
    setBusy(true);
    const r = await loadSlot(i);
    setBusy(false);
    if (r.empty) setPickTeam(i);
    else if (!r.ok) toast(r.error ?? '読み込みに失敗しました', 'error');
  };

  return (
    <div className="screen" data-testid="title-screen">
      <div className="scroll">
        <div className="title-hero">
          <div className="logo-big">BASEBALL<br />EVOLUTION 3D</div>
          <div className="logo-sub">次世代リアル3D野球</div>
          <div className="muted small-t" style={{ marginTop: 6 }} data-testid="app-version">Ver {(window as unknown as { __BE3D_VERSION__?: string }).__BE3D_VERSION__}{CHANNEL === 'dev' && <b className="dev-badge">開発版（データは本番と別に保存）</b>}</div>
        </div>
        <div style={{ maxWidth: 560, margin: '0 auto' }}>
          <div className="panel">
            <h2>セーブスロットを選択</h2>
            {!slots && <div className="spinner" />}
            {slots?.map((s, i) => (
              <div key={i} className="row" style={{ marginBottom: 10 }}>
                <button className={`btn grow ${s ? '' : 'gold'}`} disabled={busy} onClick={() => open(i)} data-testid={`slot-${i}`} style={{ textAlign: 'left' }}>
                  <div>スロット {i + 1}　{s ? '▶ つづきから' : '＋ はじめから'}</div>
                  {s && <div className="small-t muted" style={{ fontWeight: 400 }}>{s.summary}　{new Date(s.updatedAt).toLocaleString('ja-JP')}</div>}
                </button>
                <button className="btn small ghost" title="バックアップを読み込む" onClick={() => { importSlot.current = i; fileRef.current?.click(); }}>読込</button>
                {s && <button className="btn small ghost" onClick={() => setDel(i)} aria-label="削除">削除</button>}
              </div>
            ))}
            <p className="muted small-t">データはこのブラウザ内に自動保存されます（ログイン不要）。機種変更時は「設定 → データ管理」からバックアップを書き出してください。</p>
          </div>
        </div>
      </div>
      <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        const p = parseImport(await f.text());
        if (p.error || !p.data) { toast(p.error ?? '読み込み失敗', 'error'); return; }
        p.data.slot = importSlot.current;
        if (slots?.[importSlot.current]) { setPendingImport(p.data); return; }
        const ok = await replaceData(p.data);
        toast(ok ? 'バックアップを読み込みました' : '保存に失敗しました', ok ? 'success' : 'error');
      }} />
      {pendingImport && (
        <Confirm title="バックアップの読み込み" danger yesLabel="上書きする" message={`スロット${pendingImport.slot + 1}の既存データを、読み込んだバックアップで上書きします。よろしいですか？`}
          onNo={() => setPendingImport(null)} onYes={async () => { const d = pendingImport; setPendingImport(null); const ok = await replaceData(d); toast(ok ? 'バックアップを読み込みました' : '保存に失敗しました', ok ? 'success' : 'error'); }} />
      )}
      {pickTeam !== null && (
        <Modal title="担当する球団を選んでください" onClose={() => setPickTeam(null)}>
          <p className="muted small-t">チーム名・ロゴ・ユニフォームは後から「チーム編成」で自由に変更できます。</p>
          <div className="col">
            {TEAM_TEMPLATES.map((t, i) => (
              <button key={i} className="btn ghost row" style={{ justifyContent: 'flex-start' }} data-testid={`team-${i}`} disabled={busy} onClick={async () => {
                setBusy(true);
                await newGame(pickTeam, i);
                setBusy(false);
              }}>
                <Logo logo={{ shape: t.shape, text: t.logoText, bg: t.secondary, fg: '#fff' }} size={34} />
                <span style={{ marginLeft: 8 }}>{t.city} {t.name}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {del !== null && (
        <Confirm title="セーブデータの削除" danger yesLabel="削除する" message={<>スロット{del + 1}のデータを完全に削除します。<br />この操作は取り消せません。よろしいですか？</>}
          onNo={() => setDel(null)} onYes={async () => { await deleteSave(del); setDel(null); toast('削除しました'); void refresh(); }} />
      )}
    </div>
  );
}
