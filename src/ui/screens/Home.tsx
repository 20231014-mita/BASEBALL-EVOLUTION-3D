import type { Route } from '../App';
import { useGame } from '../store';
import { Logo, SaveIndicator, downloadText } from '../common';
import { exportJSON } from '../../save/db';
import { needsBackupReminder } from '../../save/reminder';
import { titleOf } from '../flow';
import { userTeam } from '../../core/season';

const TILES: { r: Route; title: string; sub: string; icon: string; primary?: boolean }[] = [
  { r: 'exhibition', title: 'クイックマッチ', sub: '好きなチームですぐに対戦', icon: '⚾', primary: true },
  { r: 'season', title: 'シーズン', sub: 'ペナントレースで日本一を目指す', icon: '🏆' },
  { r: 'training', title: '選手育成', sub: 'オリジナル選手を3年間育てる', icon: '💪' },
  { r: 'career', title: 'キャリア', sub: '新人選手として長いプロ生活へ', icon: '⭐' },
  { r: 'manager', title: '監督モード', sub: '采配と編成で勝利をつかむ', icon: '📋' },
  { r: 'team', title: 'チーム編成', sub: 'オーダー・ロゴ・トレード・補強', icon: '👥' },
  { r: 'challenge', title: 'チャレンジ', sub: '試合終盤の名場面から勝利をつかめ', icon: '🔥' },
  { r: 'derby', title: 'ホームランダービー', sub: '10アウトまでに何本打てるか', icon: '💥' },
  { r: 'practice', title: '練習', sub: '打撃・投球・守備・走塁・チュートリアル', icon: '🎯' },
  { r: 'records', title: '記録', sub: '成績・タイトル・最高記録', icon: '📊' },
  { r: 'settings', title: '設定', sub: '操作・画質・音量・データ管理', icon: '⚙️' },
];

export function HomeScreen({ go }: { go: (r: Route) => void }) {
  const { data, closeSlot, settings, setSettings, toast } = useGame();
  const lg = data!.league;
  const t = userTeam(lg);
  const sus = data!.suspended;
  return (
    <div className="screen" data-testid="home-screen">
      <div className="topbar">
        <Logo logo={t.logo} size={32} />
        <h1>{t.city}{t.name}　<span className="muted small-t">{lg.year}年</span>{titleOf(data!) && <span className="player-title" data-testid="player-title">{titleOf(data!)}</span>}</h1>
        <SaveIndicator />
        <button className="back" onClick={() => void closeSlot()}>タイトル</button>
      </div>
      <div className="scroll">
        <div className="title-hero" style={{ padding: '2vh 0 2vh' }}>
          <div className="logo-big" style={{ fontSize: 'clamp(26px,5vw,44px)' }}>BASEBALL EVOLUTION 3D</div>
        </div>
        {sus && (
          <div className="panel" style={{ maxWidth: 980, margin: '0 auto 12px', borderColor: 'var(--gold)' }}>
            <div className="row">
              <div className="grow">中断中の試合があります：{sus.state.away.short} {sus.state.score.away} - {sus.state.score.home} {sus.state.home.short}（{sus.state.inning}回{sus.state.half === 'top' ? '表' : '裏'}）</div>
              <button className="btn gold small" data-testid="resume-suspended" onClick={() => go(sus.kind === 'exhibition' ? 'exhibition' : sus.kind === 'career' ? 'career' : sus.kind === 'manager' ? 'manager' : 'season')}>再開する</button>
            </div>
          </div>
        )}
        {needsBackupReminder(data!.playSeconds, settings.lastExportAt, settings.backupSnoozeUntil, Date.now()) && (
          <div className="panel" style={{ maxWidth: 980, margin: '0 auto 12px' }} data-testid="backup-reminder">
            <div className="row">
              <div className="grow small-t">💾 {settings.lastExportAt ? `最後のバックアップ書き出しから${Math.floor((Date.now() - settings.lastExportAt) / 86400000)}日たちました。` : 'まだバックアップファイルを書き出していません。'}ブラウザのデータ消去に備えて、ファイルに書き出しておくと安心です。</div>
              <button className="btn gold small" data-testid="backup-now" onClick={() => {
                try {
                  downloadText(`be3d-slot${data!.slot + 1}-${new Date().toISOString().slice(0, 10)}.json`, exportJSON(data!));
                  setSettings({ lastExportAt: Date.now() });
                  toast('バックアップファイルを書き出しました', 'success');
                } catch (e) {
                  toast(`書き出しに失敗しました：${(e as Error).message}`, 'error');
                }
              }}>今すぐ書き出す</button>
              <button className="btn ghost small" data-testid="backup-later" onClick={() => setSettings({ backupSnoozeUntil: Date.now() + 7 * 86400000 })}>7日後に通知</button>
            </div>
          </div>
        )}
        <div className="menu-grid">
          {TILES.map((x, i) => (
            <button key={x.r} className={`tile ${x.primary ? 'primary' : ''}`} style={{ animationDelay: `${i * 0.03}s` }} onClick={() => go(x.r)} data-testid={`menu-${x.r}`}>
              <div className="t-title">{x.title}</div>
              <div className="t-sub">{x.sub}</div>
              <div className="t-icon">{x.icon}</div>
            </button>
          ))}
        </div>
        <p className="center muted small-t" style={{ marginTop: 20 }}>通算 {data!.records.wins}勝 {data!.records.losses}敗 {data!.records.ties}分 ・ プレイ時間 {Math.floor(data!.playSeconds / 3600)}時間{Math.floor((data!.playSeconds % 3600) / 60)}分</p>
      </div>
    </div>
  );
}
