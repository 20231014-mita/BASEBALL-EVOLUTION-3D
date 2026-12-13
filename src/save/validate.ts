// Strict validation / repair of save data coming from storage or from an imported file.
// Unknown or hostile input must never crash the game: anything that cannot be repaired is rejected
// with a readable reason, small inconsistencies (dangling ids, out-of-range numbers) are repaired.
import type { League } from '../core/season';
import type { Player, Team, PitchType, Position } from '../core/types';
import { ALL_PITCHES, emptyBat, emptyPit } from '../core/types';
import { autoLineup } from '../core/generate';

export interface SanitizeResult<T> { data?: T; error?: string; fixes: string[] }

const POSITIONS: Position[] = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
// eslint-disable-next-line no-control-regex
const CTRL = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029]', 'g');
/** Strip control characters and limit length (names are shown in DOM text and canvas textures). */
export function cleanText(v: unknown, max: number, def = ''): string {
  if (typeof v !== 'string') return def;
  // eslint-disable-next-line no-control-regex
  return v.replace(CTRL, '').slice(0, max);
}

class Fatal extends Error {}

function fixStats(o: unknown, empty: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...empty };
  if (isObj(o)) for (const k of Object.keys(empty)) out[k] = Math.round(num(o[k], 0, 1e7, 0));
  return out;
}

function fixPlayer(p: unknown, id: string, fixes: string[]): Player | null {
  if (!isObj(p)) return null;
  const x = p as unknown as Player;
  if (typeof x.id !== 'string') x.id = id;
  if (x.id !== id) { fixes.push(`選手IDの不一致を修正 (${id})`); x.id = id; }
  x.name = cleanText(x.name, 24, '名無し') || '名無し';
  x.number = Math.round(num(x.number, 0, 999, 0));
  x.age = Math.round(num(x.age, 14, 60, 25));
  if (!['L', 'R', 'S'].includes(x.bats)) x.bats = 'R';
  if (!['L', 'R'].includes(x.throws)) x.throws = 'R';
  if (!POSITIONS.includes(x.pos)) { x.pos = x.isPitcher ? 'P' : 'LF'; fixes.push(`${x.name}の守備位置を修正`); }
  x.subPos = Array.isArray(x.subPos) ? x.subPos.filter((s) => POSITIONS.includes(s) && (s as Position) !== 'DH') : [];
  x.isPitcher = !!x.isPitcher;
  if (!isObj(x.bat)) throw new Fatal(`選手データ（${x.name}）の能力値がありません`);
  for (const k of ['contact', 'power', 'speed', 'arm', 'fielding', 'catching', 'eye', 'mental', 'vsLeft', 'clutch'] as const) x.bat[k] = num(x.bat[k], 1, 100, 40);
  if (x.traj !== undefined) x.traj = Math.round(num(x.traj, 1, 4, 2));
  if (x.isPitcher) {
    if (!isObj(x.pit)) throw new Fatal(`投手データ（${x.name}）の投球能力がありません`);
    x.pit.velocity = num(x.pit.velocity, 90, 175, 135);
    for (const k of ['control', 'stamina', 'breaking', 'kRate', 'mental', 'fielding'] as const) x.pit[k] = num(x.pit[k], 1, 100, 40);
  }
  const seen = new Set<string>();
  x.pitches = Array.isArray(x.pitches)
    ? x.pitches.filter((a) => isObj(a) && ALL_PITCHES.includes(a.type as PitchType) && !seen.has(a.type) && seen.add(a.type)).map((a) => ({ type: a.type, level: Math.round(num(a.level, 0, 7, 1)) }))
    : [];
  if (x.isPitcher && !x.pitches.some((a) => a.type === 'FF')) x.pitches.unshift({ type: 'FF', level: 0 });
  x.level = Math.round(num(x.level, 1, 999, 1));
  x.xp = num(x.xp, 0, 1e9, 0);
  x.points = Math.round(num(x.points, 0, 1e7, 0));
  x.potential = num(x.potential, 1, 100, 50);
  if (!['early', 'normal', 'late'].includes(x.growth)) x.growth = 'normal';
  x.condition = Math.round(num(x.condition, 1, 5, 3));
  x.fatigue = num(x.fatigue, 0, 100, 0);
  x.abilities = Array.isArray(x.abilities) ? x.abilities.filter((a) => typeof a === 'string').slice(0, 60) : [];
  const ap = isObj(x.appearance) ? x.appearance : ({} as Player['appearance']);
  x.appearance = { skin: Math.round(num(ap.skin, 0, 3, 0)), hair: Math.round(num(ap.hair, 0, 4, 0)), height: num(ap.height, 140, 215, 178), build: num(ap.build, 0.8, 1.3, 1), beard: !!ap.beard };
  const se = isObj(x.season) ? x.season : ({} as Player['season']);
  x.season = { bat: fixStats(se.bat, emptyBat() as unknown as Record<string, number>) as unknown as Player['season']['bat'], pit: fixStats(se.pit, emptyPit() as unknown as Record<string, number>) as unknown as Player['season']['pit'] };
  const ca = isObj(x.career) ? x.career : ({} as Player['career']);
  x.career = { bat: fixStats(ca.bat, emptyBat() as unknown as Record<string, number>) as unknown as Player['career']['bat'], pit: fixStats(ca.pit, emptyPit() as unknown as Record<string, number>) as unknown as Player['career']['pit'] };
  x.history = Array.isArray(x.history) ? x.history.filter(isObj).map((h) => ({
    year: Math.round(num(h.year, 1900, 3000, 2027)), teamId: cleanText(h.teamId, 64),
    bat: fixStats(h.bat, emptyBat() as unknown as Record<string, number>), pit: fixStats(h.pit, emptyPit() as unknown as Record<string, number>),
  })) as unknown as Player['history'] : [];
  x.titles = Array.isArray(x.titles) ? x.titles.filter((t) => typeof t === 'string').map((t) => cleanText(t, 40)).slice(0, 200) : [];
  if (x.injuryDays !== undefined) x.injuryDays = Math.round(num(x.injuryDays, 0, 365, 0));
  return x;
}

function fixTeam(t: unknown, lg: League, fixes: string[]): Team {
  if (!isObj(t) || typeof t.id !== 'string') throw new Fatal('チームデータの形式が正しくありません');
  const x = t as unknown as Team;
  x.city = cleanText(x.city, 16);
  x.name = cleanText(x.name, 24, 'チーム') || 'チーム';
  x.short = cleanText(x.short, 6, '球団') || '球団';
  const color = (c: unknown, d: string) => (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : d);
  const col = isObj(x.colors) ? x.colors : ({} as Team['colors']);
  x.colors = { primary: color(col.primary, '#1d3d7a'), secondary: color(col.secondary, '#0d1f44'), accent: color(col.accent, '#f5c542') };
  const lo = isObj(x.logo) ? x.logo : ({} as Team['logo']);
  x.logo = { shape: ['circle', 'shield', 'diamond', 'star', 'hex'].includes(lo.shape) ? lo.shape : 'circle', text: cleanText(lo.text, 3, 'BE'), bg: color(lo.bg, '#1d3d7a'), fg: color(lo.fg, '#ffffff') };
  const exists = (id: unknown): id is string => typeof id === 'string' && !!lg.players[id];
  const before = Array.isArray(x.roster) ? x.roster.length : 0;
  x.roster = Array.isArray(x.roster) ? [...new Set(x.roster.filter(exists))] : [];
  if (x.roster.length !== before) fixes.push(`${x.name}の存在しない選手参照を削除`);
  if (x.roster.length < 9) throw new Fatal(`${x.name}の選手が不足しています`);
  const inRoster = new Set(x.roster);
  const okSlot = (s: unknown) => isObj(s) && inRoster.has(s.playerId as string) && POSITIONS.includes(s.pos as Position);
  let needAuto = false;
  for (const key of ['lineup', 'lineupNoDH'] as const) {
    const l = Array.isArray(x[key]) ? x[key] : [];
    if (l.length !== 9 || !l.every(okSlot) || new Set(l.map((s) => s.playerId)).size !== 9) needAuto = true;
  }
  x.rotation = Array.isArray(x.rotation) ? x.rotation.filter((id) => inRoster.has(id) && lg.players[id].isPitcher) : [];
  x.bullpen = Array.isArray(x.bullpen) ? x.bullpen.filter((id) => inRoster.has(id) && lg.players[id].isPitcher && !x.rotation.includes(id)) : [];
  if (x.rotation.length === 0) needAuto = true;
  x.rotationIndex = Math.round(num(x.rotationIndex, 0, 1000, 0));
  x.stadium = Math.round(num(x.stadium, 0, 99, 0));
  if (needAuto) {
    if (x.roster.filter((id) => lg.players[id].isPitcher).length === 0) throw new Fatal(`${x.name}に投手がいません`);
    autoLineup(x, lg.players);
    fixes.push(`${x.name}のオーダーを再編成`);
  }
  return x;
}

export function sanitizeLeague(raw: unknown, fixes: string[], label = 'リーグ'): League {
  if (!isObj(raw)) throw new Fatal(`${label}データがありません`);
  const lg = raw as unknown as League;
  if (!isObj(lg.players)) throw new Fatal(`${label}の選手データがありません`);
  if (!Array.isArray(lg.teams) || lg.teams.length < 2 || lg.teams.length > 32) throw new Fatal(`${label}のチームデータが正しくありません`);
  const players: Record<string, Player> = {};
  let n = 0;
  for (const [id, p] of Object.entries(lg.players)) {
    if (++n > 20000) throw new Fatal('選手数が多すぎます');
    const fp = fixPlayer(p, id, fixes);
    if (fp) players[id] = fp; else fixes.push(`壊れた選手データを除外 (${id})`);
  }
  lg.players = players;
  lg.teams = lg.teams.map((t) => fixTeam(t, lg, fixes));
  if (new Set(lg.teams.map((t) => t.id)).size !== lg.teams.length) throw new Fatal('チームIDが重複しています');
  if (!lg.teams.some((t) => t.id === lg.userTeamId)) { fixes.push('自チームの参照を修正'); lg.userTeamId = lg.teams[0].id; }
  lg.year = Math.round(num(lg.year, 1900, 3000, 2027));
  lg.day = Math.round(num(lg.day, 0, 10000, 0));
  lg.gamesPerTeam = Math.round(num(lg.gamesPerTeam, 1, 200, 30));
  if (!['regular', 'semi', 'final', 'offseason'].includes(lg.phase)) lg.phase = 'regular';
  const teamIds = new Set(lg.teams.map((t) => t.id));
  lg.schedule = Array.isArray(lg.schedule) ? lg.schedule.filter((g) => isObj(g) && teamIds.has(g.away) && teamIds.has(g.home)) : [];
  lg.history = Array.isArray(lg.history) ? lg.history.filter(isObj) : [];
  lg.news = Array.isArray(lg.news) ? lg.news.filter((s) => typeof s === 'string').map((s) => cleanText(s, 200)).slice(-200) : [];
  lg.draftPool = Array.isArray(lg.draftPool) ? lg.draftPool.map((p, i) => fixPlayer(p, isObj(p) && typeof p.id === 'string' ? p.id : `dp${i}`, fixes)).filter((p): p is Player => !!p) : [];
  lg.freeAgents = Array.isArray(lg.freeAgents) ? lg.freeAgents.filter((id) => !!players[id]) : [];
  const st = isObj(lg.settings) ? lg.settings : ({} as League['settings']);
  lg.settings = { innings: [1, 3, 6, 9].includes(st.innings) ? st.innings : 9, dh: st.dh !== false, difficulty: Math.round(num(st.difficulty, 1, 5, 3)) as League['settings']['difficulty'], control: st.control === 'manager' ? 'manager' : 'play' };
  if (lg.careerPlayerId !== undefined && !players[lg.careerPlayerId]) throw new Fatal('キャリア選手のデータがありません');
  lg.seed = Math.round(num(lg.seed, 0, 2 ** 31, 1));
  return lg;
}

/** Validate and repair a full save object. `maxVersion` = newest format this build understands. */
export function sanitizeSave<T extends { version: number; slot: number }>(raw: unknown, maxVersion: number, slotCount: number): SanitizeResult<T> {
  const fixes: string[] = [];
  try {
    if (!isObj(raw)) return { error: 'セーブデータの形式が正しくありません', fixes };
    const v = raw.version ?? 1;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return { error: 'セーブデータのバージョンが不正です', fixes };
    if (v > maxVersion) return { error: `このデータは新しいバージョン（形式${v}）のゲームで作られています。ページを再読み込みして最新版に更新してから読み込んでください`, fixes };
    const slot = raw.slot;
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= slotCount) { fixes.push('スロット番号を修正'); raw.slot = 0; }
    raw.league = sanitizeLeague(raw.league, fixes);
    if (raw.career !== undefined) {
      try { raw.career = sanitizeLeague(raw.career, fixes, 'キャリア'); } catch (e) { fixes.push(`キャリアデータを除外：${(e as Error).message}`); delete raw.career; }
    }
    if (raw.training !== undefined) {
      const tr = raw.training as Record<string, unknown>;
      const p = isObj(tr) ? (() => { try { return fixPlayer(tr.player, isObj(tr.player) && typeof tr.player.id === 'string' ? tr.player.id : 'tr', fixes); } catch { return null; } })() : null;
      if (!p) { fixes.push('育成データを除外'); delete raw.training; } else {
        tr.player = p;
        tr.turn = Math.round(num(tr.turn, 0, 1000, 0));
        tr.maxTurns = Math.round(num(tr.maxTurns, 1, 1000, 36));
        tr.trust = num(tr.trust, 0, 100, 50);
        tr.log = Array.isArray(tr.log) ? tr.log.filter(isObj).slice(-300) : [];
      }
    }
    if (raw.suspended !== undefined) {
      const s = raw.suspended as Record<string, unknown>;
      const ok = isObj(s) && isObj(s.state) && isObj((s.state as Record<string, unknown>).away) && isObj((s.state as Record<string, unknown>).home) && isObj((s.state as Record<string, unknown>).players);
      if (!ok) { fixes.push('中断中の試合データを除外'); delete raw.suspended; }
    }
    if (raw.ext !== undefined && !isObj(raw.ext)) { fixes.push('拡張データを初期化'); raw.ext = {}; }
    if (isObj(raw.ext) && raw.ext.title !== undefined && typeof raw.ext.title !== 'string') delete raw.ext.title;
    raw.createdAt = num(raw.createdAt, 0, 1e14, Date.now());
    raw.updatedAt = num(raw.updatedAt, 0, 1e14, Date.now());
    raw.playSeconds = num(raw.playSeconds, 0, 1e10, 0);
    return { data: raw as unknown as T, fixes };
  } catch (e) {
    if (e instanceof Fatal) return { error: e.message, fixes };
    return { error: `データを検証できませんでした（${(e as Error)?.message ?? e}）`, fixes };
  }
}
