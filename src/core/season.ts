// League / season management: schedule, standings, stats, playoffs, awards, offseason, draft, trades.
import { dailyRecovery, gainXp, overall, ageOneYear, shouldRetire, xpFromGame } from './development';
import { TEAM_TEMPLATES, autoLineup, makePlayer, makeTeam } from './generate';
import { type MatchSettings, type MatchState, createMatch } from './match';
import { simulateMatch } from './engine';
import { Rng, clamp, uid } from './rng';
import {
  type BatStats, type Difficulty, type PitStats, type Player, type Position, type Team, addBat, addPit, avg, emptyBat, emptyPit, era,
} from './types';

export interface GameResult { away: number; home: number; winner: 'away' | 'home' | 'tie'; innings: number; wp?: string; lp?: string; sv?: string; mvp?: string }
export interface ScheduledGame { id: string; day: number; away: string; home: string; result?: GameResult; stage?: 'regular' | 'semi' | 'final' }

export interface SeriesState { a: string; b: string; winsA: number; winsB: number; need: number; advA?: number }
export interface Award { title: string; playerId?: string; teamId?: string; name: string; value: string }

export interface League {
  id: string;
  kind: 'season' | 'career';
  year: number;
  teams: Team[];
  players: Record<string, Player>;
  userTeamId: string;
  schedule: ScheduledGame[];
  day: number;
  gamesPerTeam: number;
  phase: 'regular' | 'semi' | 'final' | 'offseason';
  semi?: SeriesState;
  final?: SeriesState;
  champion?: string;
  history: { year: number; champion: string; pennant: string; awards: Award[]; standings: { teamId: string; w: number; l: number; t: number }[] }[];
  settings: { innings: number; dh: boolean; difficulty: Difficulty; control: 'play' | 'manager' };
  news: string[];
  draftPool: Player[];
  freeAgents: string[];
  careerPlayerId?: string;
  careerPracticeDay?: number; // last league day the career player did extra practice
  seed: number;
}

export function createLeague(opts: { userTemplate: number; gamesPerTeam: number; innings: number; dh: boolean; difficulty: Difficulty; control: 'play' | 'manager'; seed?: number; kind?: 'season' | 'career' }): League {
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const rng = new Rng(seed);
  const teams: Team[] = [];
  const players: Record<string, Player> = {};
  TEAM_TEMPLATES.forEach((tpl, i) => {
    const q = 52 + rng.int(-3, 4);
    const { team, players: ps } = makeTeam(rng, tpl, q, i % 3);
    for (const p of ps) players[p.id] = p;
    if (i === opts.userTemplate) team.isUser = true;
    teams.push(team);
  });
  const lg: League = {
    id: uid('lg'), kind: opts.kind ?? 'season', year: 2027, teams, players, userTeamId: teams[opts.userTemplate].id, schedule: [], day: 0,
    gamesPerTeam: opts.gamesPerTeam, phase: 'regular', history: [], settings: { innings: opts.innings, dh: opts.dh, difficulty: opts.difficulty, control: opts.control },
    news: [], draftPool: [], freeAgents: [], seed,
  };
  // a pool of free agents for scouting / acquisition
  for (let i = 0; i < 10; i++) {
    const pitcher = i % 2 === 0;
    const pos: Position = pitcher ? 'P' : rng.pick<Position>(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']);
    const p = makePlayer(rng, { pos, isPitcher: pitcher, role: pitcher ? 'RP' : undefined, quality: 42 + rng.int(-5, 6) });
    p.number = 90 + i;
    players[p.id] = p;
    lg.freeAgents.push(p.id);
  }
  lg.schedule = makeSchedule(lg, rng);
  return lg;
}

export function makeSchedule(lg: League, rng: Rng): ScheduledGame[] {
  const ids = lg.teams.map((t) => t.id);
  const n = ids.length;
  const rounds: [string, string][][] = [];
  // circle method round robin
  const arr = [...ids];
  for (let r = 0; r < n - 1; r++) {
    const pairs: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i];
      const b = arr[n - 1 - i];
      pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(pairs);
    arr.splice(1, 0, arr.pop()!);
  }
  const days = lg.gamesPerTeam;
  const sched: ScheduledGame[] = [];
  for (let d = 0; d < days; d++) {
    const round = rounds[d % rounds.length];
    const flip = Math.floor(d / rounds.length) % 2 === 1;
    for (const [a, b] of round) {
      sched.push({ id: uid('g'), day: d, away: flip ? b : a, home: flip ? a : b, stage: 'regular' });
    }
  }
  void rng;
  return sched;
}

export function team(lg: League, id: string): Team {
  return lg.teams.find((t) => t.id === id)!;
}
export function userTeam(lg: League): Team {
  return team(lg, lg.userTeamId);
}
export function teamName(lg: League, id: string): string {
  const t = team(lg, id);
  return t ? `${t.city}${t.name}` : '?';
}

export interface StandingRow { teamId: string; w: number; l: number; t: number; pct: number; gb: number; rs: number; ra: number; streak: string }

export function standings(lg: League): StandingRow[] {
  const rows: Record<string, StandingRow & { last: string[] }> = {};
  for (const t of lg.teams) rows[t.id] = { teamId: t.id, w: 0, l: 0, t: 0, pct: 0, gb: 0, rs: 0, ra: 0, streak: '-', last: [] };
  for (const g of lg.schedule) {
    if (!g.result || g.stage !== 'regular') continue;
    const a = rows[g.away];
    const h = rows[g.home];
    a.rs += g.result.away; a.ra += g.result.home; h.rs += g.result.home; h.ra += g.result.away;
    if (g.result.winner === 'away') { a.w++; h.l++; a.last.push('W'); h.last.push('L'); }
    else if (g.result.winner === 'home') { h.w++; a.l++; h.last.push('W'); a.last.push('L'); }
    else { a.t++; h.t++; a.last.push('T'); h.last.push('T'); }
  }
  const list = Object.values(rows);
  for (const r of list) {
    r.pct = r.w + r.l > 0 ? r.w / (r.w + r.l) : 0;
    const last = r.last[r.last.length - 1];
    if (last) {
      let n = 0;
      for (let i = r.last.length - 1; i >= 0 && r.last[i] === last; i--) n++;
      r.streak = `${n}${last === 'W' ? '連勝' : last === 'L' ? '連敗' : '分'}`;
    }
  }
  list.sort((a, b) => b.pct - a.pct || (b.w - a.w) || ((b.rs - b.ra) - (a.rs - a.ra)));
  const top = list[0];
  for (const r of list) r.gb = ((top.w - r.w) + (r.l - top.l)) / 2;
  return list.map(({ last: _l, ...r }) => r);
}

export function todaysGames(lg: League): ScheduledGame[] {
  return lg.schedule.filter((g) => g.day === lg.day && !g.result);
}
export function userGameToday(lg: League): ScheduledGame | undefined {
  return todaysGames(lg).find((g) => g.away === lg.userTeamId || g.home === lg.userTeamId);
}

export function matchSettingsFor(lg: League, g: ScheduledGame): MatchSettings {
  const home = team(lg, g.home);
  const difficulty = lg.settings.difficulty;
  return {
    innings: g.stage === 'regular' ? lg.settings.innings : Math.max(lg.settings.innings, 3),
    dh: lg.settings.dh, stadium: home.stadium, time: (g.day % 3 === 0 ? 'day' : 'night') as MatchSettings['time'],
    difficulty, extraLimit: Math.max(lg.settings.innings + 3, 4),
    mode: lg.kind === 'career' ? 'career' : g.stage !== 'regular' ? 'playoff' : lg.settings.control === 'manager' ? 'manager' : 'season',
    careerPlayerId: lg.careerPlayerId,
  };
}

export function createLeagueMatch(lg: League, g: ScheduledGame, userControl: 'human' | 'manager' | 'cpu'): MatchState {
  const away = team(lg, g.away);
  const home = team(lg, g.home);
  // refresh lineups so injured players are excluded
  for (const t of [away, home]) if (!t.isUser || lineupInvalid(lg, t)) autoLineup(t, lg.players);
  if (lg.kind === 'career' && lg.careerPlayerId) ensureCareerSlot(lg, team(lg, lg.userTeamId));
  return createMatch({
    away, home, players: lg.players, settings: matchSettingsFor(lg, g),
    awayControl: away.id === lg.userTeamId ? userControl : 'cpu',
    homeControl: home.id === lg.userTeamId ? userControl : 'cpu',
  });
}

/** Career mode: the user's player always starts (hitter) or is in the rotation (pitcher). */
export function ensureCareerSlot(lg: League, t: Team): void {
  const id = lg.careerPlayerId;
  if (!id || !t.roster.includes(id)) return;
  const p = lg.players[id];
  if (!p || (p.injuryDays ?? 0) > 0) return;
  if (p.isPitcher) {
    if (!t.rotation.includes(id)) {
      t.bullpen = t.bullpen.filter((x) => x !== id);
      if (t.rotation.length >= 5) { const out = t.rotation.pop()!; t.bullpen.unshift(out); lg.players[out].role = 'RP'; }
      t.rotation.unshift(id);
      t.rotationIndex = 0;
      p.role = 'SP';
    }
    return;
  }
  for (const key of ['lineup', 'lineupNoDH'] as const) {
    const l = t[key];
    if (l.some((s) => s.playerId === id)) continue;
    let i = l.findIndex((s) => s.pos === p.pos);
    if (i < 0 && key === 'lineup') i = l.findIndex((s) => s.pos === 'DH');
    if (i < 0) i = l.findIndex((s) => s.pos !== 'P' && s.pos !== 'C');
    if (i >= 0) l[i] = { playerId: id, pos: l[i].pos };
  }
}

export function lineupInvalid(lg: League, t: Team): boolean {
  const ids = [...t.lineup.map((s) => s.playerId), ...t.lineupNoDH.map((s) => s.playerId)];
  return ids.some((id) => !lg.players[id] || lg.players[id].retired || (lg.players[id].injuryDays ?? 0) > 0 || !t.roster.includes(id)) || t.lineup.length !== 9 || t.lineupNoDH.length !== 9 || t.rotation.length === 0;
}

/** Apply a finished match to league stats, player growth, fatigue and the schedule. */
export function recordGame(lg: League, g: ScheduledGame, s: MatchState, rng: Rng): void {
  const winner = s.winner ?? 'tie';
  g.result = {
    away: s.score.away, home: s.score.home, winner, innings: s.inning,
    wp: s.record.winP, lp: s.record.loseP, sv: s.record.saveP,
  };
  let mvp: { id: string; v: number } | null = null;
  for (const side of ['away', 'home'] as const) {
    const tg = s[side];
    const t = team(lg, tg.teamId);
    const won = winner === side;
    const playedIds = new Set<string>([...Object.keys(tg.bat), ...Object.keys(tg.pit)]);
    for (const id of playedIds) {
      const p = lg.players[id];
      if (!p) continue;
      const b: BatStats | undefined = tg.bat[id];
      const ps: PitStats | undefined = tg.pit[id];
      const isPit = !!ps && ps.NP > 0;
      if (b && (b.PA > 0 || !p.isPitcher)) {
        const bb = { ...b, G: 1 };
        addBat(p.season.bat, bb);
      }
      if (ps && isPit) {
        const pp = { ...ps, G: 1 };
        addPit(p.season.pit, pp);
        // pitcher fatigue
        p.fatigue = clamp(p.fatigue + ps.NP * 0.75 + (ps.GS ? 25 : 8), 0, 100);
      } else {
        p.fatigue = clamp(p.fatigue + 6, 0, 100);
      }
      const xp = xpFromGame(b, isPit ? ps : undefined, won);
      gainXp(p, xp * (lg.kind === 'career' && id === lg.careerPlayerId ? 1.6 : 1));
      const v = (b ? b.H * 2 + b.HR * 4 + b.RBI * 2 + b.SB : 0) + (isPit && ps ? ps.OUTS * 0.4 + ps.SO - ps.ER * 2 + ps.W * 3 : 0) + (won ? 2 : 0);
      if (!mvp || v > mvp.v) mvp = { id, v };
      // small injury chance
      if (rng.chance(0.002)) { p.injuryDays = rng.int(3, 20); lg.news.unshift(`${p.name} が負傷（全治${p.injuryDays}日）`); }
    }
    t.rotationIndex = (t.rotationIndex + 1) % Math.max(1, t.rotation.length);
    // starter used today -> rotation continues even if a substitute started
  }
  if (mvp) g.result.mvp = mvp.id;
  // series bookkeeping
  if (g.stage === 'semi' && lg.semi) bumpSeries(lg.semi, g, winner);
  if (g.stage === 'final' && lg.final) bumpSeries(lg.final, g, winner);
}

function bumpSeries(sr: SeriesState, g: ScheduledGame, winner: 'away' | 'home' | 'tie') {
  if (winner === 'tie') return;
  const w = winner === 'away' ? g.away : g.home;
  if (w === sr.a) sr.winsA++; else sr.winsB++;
}

/** Simulate all games of the current day except the user's game. */
export async function simulateOthers(lg: League, rng: Rng): Promise<void> {
  for (const g of todaysGames(lg)) {
    if (g.away === lg.userTeamId || g.home === lg.userTeamId) continue;
    await simGame(lg, g, rng);
  }
}

export async function simGame(lg: League, g: ScheduledGame, rng: Rng): Promise<MatchState> {
  const st = createLeagueMatch(lg, g, 'cpu');
  st.settings.difficulty = 3;
  st.settings.careerPlayerId = undefined;
  st.rng = rng.int(0, 2 ** 30);
  const res = await simulateMatch(st);
  recordGame(lg, g, res, rng);
  return res;
}

/** Advance to the next day once all today's games are done. */
export function endDay(lg: League, rng: Rng): void {
  const played = new Set<string>();
  for (const g of lg.schedule) if (g.day === lg.day) { played.add(g.away); played.add(g.home); }
  for (const p of Object.values(lg.players)) dailyRecovery(p, rng);
  lg.day++;
  advancePhase(lg, rng);
}

export function regularDone(lg: League): boolean {
  return lg.schedule.filter((g) => g.stage === 'regular').every((g) => g.result);
}

function seriesDone(sr: SeriesState): boolean {
  return sr.winsA + (sr.advA ?? 0) >= sr.need || sr.winsB >= sr.need;
}
function seriesWinner(sr: SeriesState): string {
  return sr.winsA + (sr.advA ?? 0) >= sr.need ? sr.a : sr.b;
}

/** Moves the league into playoffs / offseason when appropriate. */
export function advancePhase(lg: League, rng: Rng): void {
  if (lg.phase === 'regular' && regularDone(lg)) {
    const st = standings(lg);
    lg.semi = { a: st[1].teamId, b: st[2].teamId, winsA: 0, winsB: 0, need: 2 };
    lg.phase = 'semi';
    lg.news.unshift(`レギュラーシーズン終了！ 優勝は${teamName(lg, st[0].teamId)}`);
    scheduleSeriesGame(lg, lg.semi, 'semi');
    return;
  }
  if (lg.phase === 'semi' && lg.semi) {
    if (seriesDone(lg.semi)) {
      const st = standings(lg);
      const w = seriesWinner(lg.semi);
      lg.final = { a: st[0].teamId, b: w, winsA: 0, winsB: 0, need: 3, advA: 1 };
      lg.phase = 'final';
      lg.news.unshift(`プレーオフ：${teamName(lg, w)}が優勝決定戦へ進出`);
      scheduleSeriesGame(lg, lg.final, 'final');
    } else if (!lg.schedule.some((g) => g.stage === 'semi' && !g.result)) scheduleSeriesGame(lg, lg.semi, 'semi');
    return;
  }
  if (lg.phase === 'final' && lg.final) {
    if (seriesDone(lg.final)) {
      lg.champion = seriesWinner(lg.final);
      lg.phase = 'offseason';
      lg.news.unshift(`🏆 ${teamName(lg, lg.champion)} が日本一！`);
      finalizeSeason(lg, rng);
    } else if (!lg.schedule.some((g) => g.stage === 'final' && !g.result)) scheduleSeriesGame(lg, lg.final, 'final');
  }
}

function scheduleSeriesGame(lg: League, sr: SeriesState, stage: 'semi' | 'final') {
  const n = lg.schedule.filter((g) => g.stage === stage).length;
  const home = n % 2 === 0 ? sr.a : sr.b;
  const away = home === sr.a ? sr.b : sr.a;
  lg.schedule.push({ id: uid('g'), day: lg.day, away, home, stage });
}

export function seasonAwards(lg: League): Award[] {
  const ps = Object.values(lg.players).filter((p) => !p.retired && lg.teams.some((t) => t.roster.includes(p.id)));
  const gp = Math.max(1, lg.gamesPerTeam);
  const qualPA = gp * 3.1 * (lg.settings.innings / 9);
  const qualOuts = gp * 3 * (lg.settings.innings / 9);
  const teamOf = (id: string) => lg.teams.find((t) => t.roster.includes(id))?.id;
  const best = (list: Player[], f: (p: Player) => number, lowBetter = false) => {
    let b: Player | undefined;
    for (const p of list) if (!b || (lowBetter ? f(p) < f(b) : f(p) > f(b))) b = p;
    return b;
  };
  const awards: Award[] = [];
  const add = (title: string, p: Player | undefined, value: string) => {
    if (p) awards.push({ title, playerId: p.id, teamId: teamOf(p.id), name: p.name, value });
  };
  const hitters = ps.filter((p) => p.season.bat.PA >= qualPA);
  const pitchers = ps.filter((p) => p.season.pit.OUTS >= qualOuts);
  const h = best(hitters, (p) => avg(p.season.bat)); add('首位打者', h, h ? avg(h.season.bat).toFixed(3) : '');
  const hr = best(ps, (p) => p.season.bat.HR); add('本塁打王', hr, `${hr?.season.bat.HR ?? 0}本`);
  const rbi = best(ps, (p) => p.season.bat.RBI); add('打点王', rbi, `${rbi?.season.bat.RBI ?? 0}打点`);
  const sb = best(ps, (p) => p.season.bat.SB); add('盗塁王', sb, `${sb?.season.bat.SB ?? 0}盗塁`);
  const w = best(ps, (p) => p.season.pit.W); add('最多勝', w, `${w?.season.pit.W ?? 0}勝`);
  const e = best(pitchers, (p) => era(p.season.pit), true); add('最優秀防御率', e, e ? era(e.season.pit).toFixed(2) : '');
  const k = best(ps, (p) => p.season.pit.SO); add('最多奪三振', k, `${k?.season.pit.SO ?? 0}個`);
  const sv = best(ps, (p) => p.season.pit.SV); if (sv && sv.season.pit.SV > 0) add('最多セーブ', sv, `${sv.season.pit.SV}S`);
  const mvp = best(ps, (p) => {
    const b = p.season.bat;
    const pt = p.season.pit;
    return b.H * 1 + b.HR * 3 + b.RBI * 1.2 + b.SB * 0.5 + b.BB * 0.5 + pt.W * 6 + pt.SO * 0.4 + pt.OUTS * 0.2 - pt.ER * 1 + pt.SV * 2;
  });
  add('MVP', mvp, '');
  return awards.filter((a) => a.playerId);
}

function finalizeSeason(lg: League, rng: Rng) {
  const awards = seasonAwards(lg);
  for (const a of awards) {
    const p = lg.players[a.playerId!];
    if (p) p.titles.push(`${lg.year} ${a.title}`);
  }
  const st = standings(lg);
  lg.history.push({ year: lg.year, champion: lg.champion!, pennant: st[0].teamId, awards, standings: st.map((r) => ({ teamId: r.teamId, w: r.w, l: r.l, t: r.t })) });
  // move season stats into career / history
  for (const t of lg.teams) {
    for (const id of t.roster) {
      const p = lg.players[id];
      if (!p) continue;
      if (p.season.bat.G || p.season.pit.G) p.history.push({ year: lg.year, teamId: t.id, bat: { ...p.season.bat }, pit: { ...p.season.pit } });
      addBat(p.career.bat, p.season.bat);
      addPit(p.career.pit, p.season.pit);
    }
  }
  // draft pool for the offseason
  lg.draftPool = [];
  for (let i = 0; i < 18; i++) {
    const pitcher = i % 2 === 0;
    const pos: Position = pitcher ? 'P' : rng.pick<Position>(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']);
    const p = makePlayer(rng, { pos, isPitcher: pitcher, role: pitcher ? (rng.chance(0.5) ? 'SP' : 'RP') : undefined, quality: 38 + rng.int(-4, 12), age: rng.int(18, 22) });
    p.potential = clamp(Math.round(rng.normal(65, 15)), 30, 99);
    p.level = 1;
    p.abilities = [];
    lg.draftPool.push(p);
  }
}

/** Value used by trades and the CPU draft. */
export function playerValue(p: Player): number {
  const ageAdj = p.age < 25 ? (25 - p.age) * 1.5 : p.age > 30 ? -(p.age - 30) * 2.5 : 0;
  return overall(p) + ageAdj + p.potential * 0.15;
}

export function evaluateTrade(lg: League, give: string[], get: string[]): { accept: boolean; diff: number } {
  const gv = give.reduce((a, id) => a + playerValue(lg.players[id]), 0);
  const tv = get.reduce((a, id) => a + playerValue(lg.players[id]), 0);
  const diff = gv - tv * 1.08;
  return { accept: diff >= 0 && give.length > 0 && get.length > 0, diff };
}

export function executeTrade(lg: League, otherTeamId: string, give: string[], get: string[]): boolean {
  const mine = userTeam(lg);
  const other = team(lg, otherTeamId);
  if (!evaluateTrade(lg, give, get).accept) return false;
  mine.roster = mine.roster.filter((id) => !give.includes(id)).concat(get);
  other.roster = other.roster.filter((id) => !get.includes(id)).concat(give);
  autoLineup(mine, lg.players);
  autoLineup(other, lg.players);
  lg.news.unshift(`トレード成立：${give.map((id) => lg.players[id].name).join('・')} ⇔ ${get.map((id) => lg.players[id].name).join('・')}`);
  return true;
}

export const ROSTER_MAX = 30;

export function signFreeAgent(lg: League, id: string): string | null {
  const mine = userTeam(lg);
  if (mine.roster.length >= ROSTER_MAX) return `支配下登録は最大${ROSTER_MAX}人です`;
  if (!lg.freeAgents.includes(id)) return '獲得できません';
  lg.freeAgents = lg.freeAgents.filter((x) => x !== id);
  mine.roster.push(id);
  const used = new Set(mine.roster.map((r) => lg.players[r]?.number));
  const p = lg.players[id];
  while (used.has(p.number)) p.number = (p.number + 1) % 100;
  lg.news.unshift(`${p.name} を獲得`);
  return null;
}

export function releasePlayer(lg: League, id: string): string | null {
  const mine = userTeam(lg);
  if (mine.roster.length <= 20) return '登録選手が少なすぎます';
  const p = lg.players[id];
  if (p.isPitcher && mine.roster.filter((r) => lg.players[r].isPitcher).length <= 8) return '投手が足りなくなります';
  if (!p.isPitcher && mine.roster.filter((r) => !lg.players[r].isPitcher).length <= 10) return '野手が足りなくなります';
  mine.roster = mine.roster.filter((x) => x !== id);
  lg.freeAgents.push(id);
  autoLineup(mine, lg.players);
  return null;
}

/** Draft: user picks one; CPU teams pick in reverse standings order. */
export function runDraft(lg: League, userPicks: string[], rng: Rng): string[] {
  const order = [...(lg.history[lg.history.length - 1]?.standings ?? lg.teams.map((t) => ({ teamId: t.id })))].reverse().map((r) => r.teamId);
  const log: string[] = [];
  const pool = [...lg.draftPool];
  const rounds = 3;
  const userQueue = [...userPicks];
  for (let r = 0; r < rounds; r++) {
    for (const tid of order) {
      if (!pool.length) break;
      let pick: Player | undefined;
      if (tid === lg.userTeamId) {
        while (userQueue.length && !pick) {
          const id = userQueue.shift()!;
          pick = pool.find((p) => p.id === id);
        }
        if (!pick) continue; // user passes
      } else {
        pool.sort((a, b) => playerValue(b) - playerValue(a) + rng.normal(0, 3));
        pick = pool[0];
      }
      pool.splice(pool.indexOf(pick), 1);
      lg.players[pick.id] = pick;
      const t = team(lg, tid);
      t.roster.push(pick.id);
      const used = new Set(t.roster.map((id) => lg.players[id]?.number));
      let n = rng.int(30, 99);
      while (used.has(n)) n = (n + 1) % 100;
      pick.number = n;
      log.push(`${r + 1}巡目 ${t.city}${t.name}：${pick.name}（${pick.isPitcher ? '投手' : pick.pos}）`);
    }
  }
  lg.draftPool = [];
  return log;
}

/** Start the next season: aging, retirements, roster trimming, new schedule. */
export function startNextSeason(lg: League, rng: Rng): string[] {
  const notes: string[] = [];
  for (const t of lg.teams) {
    for (const id of [...t.roster]) {
      const p = lg.players[id];
      notes.push(...ageOneYear(p, rng));
      if (shouldRetire(p, rng) && !(lg.kind === 'career' && id === lg.careerPlayerId)) {
        p.retired = true;
        t.roster = t.roster.filter((x) => x !== id);
        notes.push(`${p.name}（${t.city}${t.name}・${p.age}歳）が現役引退`);
      }
      p.season = { bat: emptyBat(), pit: emptyPit() };
      p.fatigue = 0;
      p.injuryDays = 0;
    }
    // CPU teams: trim or fill rosters to keep 25-30
    const pitchers = () => t.roster.filter((id) => lg.players[id].isPitcher);
    const hitters = () => t.roster.filter((id) => !lg.players[id].isPitcher);
    while (pitchers().length < 11) {
      const p = makePlayer(rng, { pos: 'P', isPitcher: true, role: pitchers().length < 5 ? 'SP' : 'RP', quality: 46, age: rng.int(22, 27) });
      p.number = 60 + pitchers().length;
      lg.players[p.id] = p; t.roster.push(p.id);
      notes.push(`${t.city}${t.name} が ${p.name} を補強`);
    }
    while (hitters().length < 12) {
      const pos = rng.pick<Position>(['C', 'SS', '2B', 'CF', '3B', '1B', 'LF', 'RF']);
      const p = makePlayer(rng, { pos, quality: 46, age: rng.int(22, 27) });
      p.number = 70 + hitters().length;
      lg.players[p.id] = p; t.roster.push(p.id);
      notes.push(`${t.city}${t.name} が ${p.name} を補強`);
    }
    if (!t.isUser) {
      while (t.roster.length > 28) {
        const worst = [...t.roster].sort((a, b) => playerValue(lg.players[a]) - playerValue(lg.players[b]))[0];
        t.roster = t.roster.filter((x) => x !== worst);
        lg.freeAgents.push(worst);
      }
    }
    for (const id of t.roster) if (lg.players[id].pos === 'P' && !lg.players[id].isPitcher) lg.players[id].pos = 'DH';
    t.rotationIndex = 0;
    autoLineup(t, lg.players);
  }
  // keep free agent pool reasonable
  lg.freeAgents = lg.freeAgents.filter((id) => lg.players[id] && !lg.players[id].retired).slice(-20);
  lg.year++;
  lg.day = 0;
  lg.phase = 'regular';
  lg.semi = undefined;
  lg.final = undefined;
  lg.champion = undefined;
  lg.schedule = makeSchedule(lg, rng);
  // prune retired players not referenced anymore (keep user-created / history-relevant ones)
  const referenced = new Set<string>([...lg.teams.flatMap((t) => t.roster), ...lg.freeAgents]);
  for (const [id, p] of Object.entries(lg.players)) {
    if (!referenced.has(id) && p.retired && !p.isUserCreated && p.titles.length === 0) delete lg.players[id];
  }
  lg.news.unshift(`${lg.year}年シーズン開幕！`);
  lg.news = lg.news.slice(0, 60);
  return notes;
}

export function leaders(lg: League, key: string, n = 10): { p: Player; v: number; teamId?: string }[] {
  const ps = Object.values(lg.players).filter((p) => lg.teams.some((t) => t.roster.includes(p.id)));
  const gp = Math.max(1, lg.schedule.filter((g) => g.result && g.stage === 'regular' && (g.away === lg.userTeamId || g.home === lg.userTeamId)).length);
  const qualPA = gp * 3.1 * (lg.settings.innings / 9);
  const qualOuts = gp * 3 * (lg.settings.innings / 9);
  const val: Record<string, (p: Player) => number | null> = {
    AVG: (p) => (p.season.bat.PA >= qualPA ? avg(p.season.bat) : null),
    HR: (p) => p.season.bat.HR,
    RBI: (p) => p.season.bat.RBI,
    H: (p) => p.season.bat.H,
    SB: (p) => p.season.bat.SB,
    ERA: (p) => (p.season.pit.OUTS >= qualOuts ? -era(p.season.pit) : null),
    W: (p) => p.season.pit.W,
    SO: (p) => p.season.pit.SO,
    SV: (p) => p.season.pit.SV,
  };
  const f = val[key];
  const rows = ps.map((p) => ({ p, v: f(p) })).filter((r) => r.v !== null && (r.v as number) !== 0) as { p: Player; v: number }[];
  rows.sort((a, b) => b.v - a.v);
  return rows.slice(0, n).map((r) => ({ ...r, v: key === 'ERA' ? -r.v : r.v, teamId: lg.teams.find((t) => t.roster.includes(r.p.id))?.id }));
}
