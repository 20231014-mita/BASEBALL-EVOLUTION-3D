// Game state + rules engine. Everything here is plain data so a match can be
// saved mid-game and restored exactly.
import { type Defender, type PlayOutcome, defensiveSpots } from './play';
import { STADIUMS } from './field';
import { rollConditions, type Weather, type Wind } from './weather';
import { Rng, uid } from './rng';
import {
  type BatStats, type Difficulty, type FieldPos, type LineupSlot, type PitStats, type Player, type Position, type Team,
  type TimeOfDay, emptyBat, emptyPit,
} from './types';
import { batterSide } from './batting';

export type Side = 'away' | 'home';

export interface TeamGame {
  teamId: string;
  name: string;
  short: string;
  colors: Team['colors'];
  logo: Team['logo'];
  order: string[]; // 9 batting order ids
  pos: Record<string, Position>; // current position of players in the game
  pitcherId: string;
  starterId: string;
  bench: string[];
  bullpen: string[];
  removed: string[];
  idx: number; // next batter index
  pitches: Record<string, number>;
  bat: Record<string, BatStats>;
  pit: Record<string, PitStats>;
  line: number[];
  H: number;
  E: number;
  LOB: number;
  pitcherOrder: string[];
  control: 'human' | 'cpu' | 'manager';
}

export interface MatchSettings {
  innings: number; // 1,3,6,9
  dh: boolean;
  stadium: number;
  time: TimeOfDay;
  difficulty: Difficulty;
  extraLimit: number; // max innings (12)
  mode: 'exhibition' | 'season' | 'career' | 'derby' | 'practice' | 'manager' | 'playoff';
  careerPlayerId?: string;
  /** the user's at-bats / pitches are decided by the CPU (user still manages) */
  autoBat?: boolean;
  autoPitch?: boolean;
  /** decided when the match is created (see core/weather) */
  weather?: Weather;
  wind?: Wind;
  /** wind effects switched off in the player's settings */
  noWind?: boolean;
}

export interface MatchState {
  id: string;
  version: number;
  settings: MatchSettings;
  away: TeamGame;
  home: TeamGame;
  players: Record<string, Player>;
  inning: number;
  half: 'top' | 'bottom';
  outs: number;
  balls: number;
  strikes: number;
  bases: (string | null)[];
  score: { away: number; home: number };
  over: boolean;
  winner?: Side | 'tie';
  /** the game ended on a walk-off (サヨナラ) */
  walkoff?: boolean;
  log: { inning: number; half: 'top' | 'bottom'; text: string }[];
  rng: number;
  resp: Record<string, string>; // runner id -> responsible pitcher id
  unearned: string[]; // runner ids who reached on error
  record: { winP?: string; loseP?: string; saveP?: string; leader?: Side | null; potW?: Record<Side, string | undefined>; potL?: Record<Side, string | undefined> };
  humanPitchLog: { x: number; y: number; type: string; swung: boolean; contact: boolean }[];
  humanSwingLog: { x: number; y: number; swung: boolean; inZone: boolean }[];
  pitchesThisAB: number;
  playIndex: number;
  meta?: Record<string, unknown>;
}

export const MATCH_VERSION = 1;

export function makeTeamGame(team: Team, players: Record<string, Player>, dh: boolean, control: TeamGame['control'], starterOverride?: string): TeamGame {
  const lineup: LineupSlot[] = (dh ? team.lineup : team.lineupNoDH).map((s) => ({ ...s }));
  const rotationStarter = starterOverride ?? team.rotation[team.rotationIndex % Math.max(1, team.rotation.length)];
  let starter = rotationStarter;
  // if the rotation starter is exhausted, pick the most rested starter/reliever
  const pick = players[starter];
  if (!pick || pick.fatigue > 55 || pick.injuryDays) {
    const cands = [...team.rotation, ...team.bullpen].map((id) => players[id]).filter((p) => p && !p.injuryDays);
    cands.sort((a, b) => a.fatigue - b.fatigue);
    if (cands[0]) starter = cands[0].id;
  }
  if (!dh) {
    const pi = lineup.findIndex((s) => s.pos === 'P');
    if (pi >= 0) lineup[pi] = { playerId: starter, pos: 'P' };
  }
  const pos: Record<string, Position> = {};
  for (const s of lineup) pos[s.playerId] = s.pos;
  pos[starter] = 'P';
  const inLineup = new Set([...lineup.map((s) => s.playerId), starter]);
  const avail = team.roster.filter((id) => players[id] && !players[id].retired && !players[id].injuryDays && !inLineup.has(id));
  const bench = avail.filter((id) => !players[id].isPitcher);
  const bullpen = avail.filter((id) => players[id].isPitcher && (team.bullpen.includes(id) || players[id].fatigue < 25));
  const bat: Record<string, BatStats> = {};
  const pit: Record<string, PitStats> = {};
  return {
    teamId: team.id, name: `${team.city}${team.name}`, short: team.short, colors: { ...team.colors }, logo: { ...team.logo },
    order: lineup.map((s) => s.playerId), pos, pitcherId: starter, starterId: starter, bench, bullpen, removed: [], idx: 0,
    pitches: {}, bat, pit, line: [], H: 0, E: 0, LOB: 0, pitcherOrder: [starter], control,
  };
}

export function createMatch(opts: {
  away: Team; home: Team; players: Record<string, Player>; settings: MatchSettings;
  awayControl: TeamGame['control']; homeControl: TeamGame['control']; seed?: number;
  awayStarter?: string; homeStarter?: string;
}): MatchState {
  const ids = new Set([...opts.away.roster, ...opts.home.roster]);
  const players: Record<string, Player> = {};
  for (const id of ids) if (opts.players[id]) players[id] = structuredClone(opts.players[id]);
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  if (!opts.settings.weather || !opts.settings.wind) {
    const c = rollConditions(seed, opts.settings.stadium);
    opts = { ...opts, settings: { ...opts.settings, weather: opts.settings.weather ?? c.weather, wind: opts.settings.wind ?? c.wind } };
  }
  const st: MatchState = {
    id: uid('m'), version: MATCH_VERSION, settings: opts.settings,
    away: makeTeamGame(opts.away, players, opts.settings.dh, opts.awayControl, opts.awayStarter),
    home: makeTeamGame(opts.home, players, opts.settings.dh, opts.homeControl, opts.homeStarter),
    players, inning: 1, half: 'top', outs: 0, balls: 0, strikes: 0, bases: [null, null, null],
    score: { away: 0, home: 0 }, over: false, log: [], rng: seed,
    resp: {}, unearned: [], record: { leader: null, potW: { away: undefined, home: undefined }, potL: { away: undefined, home: undefined } },
    humanPitchLog: [], humanSwingLog: [], pitchesThisAB: 0, playIndex: 0,
  };
  for (const side of ['away', 'home'] as Side[]) {
    const tg = st[side];
    for (const id of tg.order) tg.bat[id] = emptyBat();
    tg.pit[tg.pitcherId] = emptyPit();
    tg.pit[tg.pitcherId].GS = 1;
    tg.line = [];
  }
  st.away.line.push(0);
  return st;
}

// ---------------- accessors ----------------
export class Match {
  s: MatchState;
  rng: Rng;
  constructor(s: MatchState) {
    this.s = s;
    this.rng = new Rng(s.rng);
  }
  sync() { this.s.rng = this.rng.state; }
  get offSide(): Side { return this.s.half === 'top' ? 'away' : 'home'; }
  get defSide(): Side { return this.s.half === 'top' ? 'home' : 'away'; }
  get off(): TeamGame { return this.s[this.offSide]; }
  get def(): TeamGame { return this.s[this.defSide]; }
  p(id: string): Player { return this.s.players[id]; }
  get batterId(): string { return this.off.order[this.off.idx % 9]; }
  get batter(): Player { return this.p(this.batterId); }
  get pitcher(): Player { return this.p(this.def.pitcherId); }
  get stadium() { return STADIUMS[this.s.settings.stadium] ?? STADIUMS[0]; }
  onDeck(n = 1): Player { return this.p(this.off.order[(this.off.idx + n) % 9]); }
  runnersOn(): boolean[] { return this.s.bases.map((b) => !!b); }
  risp(): boolean { return !!this.s.bases[1] || !!this.s.bases[2]; }

  defense(buntExpected = false): Defender[] {
    const tg = this.def;
    const side = batterSide(this.batter, this.pitcher.throws);
    const spots = defensiveSpots(side, this.runnersOn(), this.s.outs, buntExpected, this.batter.bat.power);
    const out: Defender[] = [];
    for (const [id, pos] of Object.entries(tg.pos)) {
      if (pos === 'DH' || tg.removed.includes(id)) continue;
      if (!tg.order.includes(id) && id !== tg.pitcherId) continue;
      if (pos === 'P' && id !== tg.pitcherId) continue;
      out.push({ pos: pos as FieldPos, player: this.p(id), spot: spots[pos as FieldPos] });
    }
    // safety: ensure 9 unique positions
    const seen = new Set<string>();
    return out.filter((d) => (seen.has(d.pos) ? false : (seen.add(d.pos), true)));
  }

  pitcherFatigue(id = this.def.pitcherId): number {
    const p = this.p(id);
    const n = this.def.pitches[id] ?? 0;
    const limit = 45 + (p.pit?.stamina ?? 40) * 0.95 + (p.abilities.includes('workhorse') ? 10 : 0);
    const pre = p.fatigue * 0.6;
    return Math.max(0, Math.min(1.5, (n + pre) / limit));
  }

  addLog(text: string) {
    this.s.log.push({ inning: this.s.inning, half: this.s.half, text });
    if (this.s.log.length > 400) this.s.log.splice(0, this.s.log.length - 400);
  }

  private batStat(id: string, side = this.offSide): BatStats {
    const tg = this.s[side];
    return (tg.bat[id] ??= emptyBat());
  }
  private pitStat(id = this.def.pitcherId): PitStats {
    const tg = this.def;
    return (tg.pit[id] ??= emptyPit());
  }

  // ---------------- pitch outcomes ----------------
  countPitch() {
    const id = this.def.pitcherId;
    this.def.pitches[id] = (this.def.pitches[id] ?? 0) + 1;
    this.pitStat().NP++;
    this.s.pitchesThisAB++;
  }

  ball(): 'walk' | 'ball' {
    this.s.balls++;
    if (this.s.balls >= 4) {
      this.walk(false);
      return 'walk';
    }
    return 'ball';
  }

  /** Is the batter allowed to run on an uncaught third strike? (1B unoccupied, or two outs) */
  canRunOnDroppedThird(): boolean {
    return !this.s.bases[0] || this.s.outs === 2;
  }

  /**
   * @param drop for a third strike the catcher did not hold: `safe` = the batter reached first
   * (振り逃げ). Ignored unless the batter may run (see canRunOnDroppedThird) or for bunt fouls.
   * The pitcher is still credited with the strikeout either way.
   */
  strike(kind: 'called' | 'swinging' | 'foul' | 'buntfoul', drop?: { safe: boolean }): 'strikeout' | 'strike' | 'foul' | 'droppedthird' {
    if (kind === 'foul') {
      if (this.s.strikes < 2) this.s.strikes++;
      return 'foul';
    }
    this.s.strikes++;
    if (this.s.strikes >= 3) {
      const b = this.batter;
      const bs = this.batStat(b.id);
      bs.PA++; bs.AB++; bs.SO++;
      this.pitStat().SO++;
      const label = kind === 'called' ? '見逃し三振' : kind === 'buntfoul' ? 'スリーバント失敗' : '空振り三振';
      if (drop && kind !== 'buntfoul' && this.canRunOnDroppedThird()) {
        if (drop.safe) {
          // batter becomes a runner; forced runners advance
          const nb = [...this.s.bases];
          const runs: string[] = [];
          if (nb[0]) {
            if (nb[1]) {
              if (nb[2]) runs.push(nb[2]);
              nb[2] = nb[1];
            }
            nb[1] = nb[0];
          }
          nb[0] = b.id;
          this.s.bases = nb;
          this.s.resp[b.id] = this.def.pitcherId;
          this.addLog(`${b.name} ${label}　振り逃げで出塁${runs.length ? '（押し出し）' : ''}`);
          this.scoreRuns(runs, true);
          this.nextBatter();
          return 'droppedthird';
        }
        this.addLog(`${b.name} ${label}（振り逃げ　一塁アウト）`);
      } else {
        this.addLog(`${b.name} ${label}`);
      }
      this.recordOut(1);
      this.nextBatter();
      return 'strikeout';
    }
    return 'strike';
  }

  /** Balk: every runner advances one base; the count is unchanged. */
  balk() {
    if (!this.s.bases.some(Boolean)) return false;
    this.advanceAll('ボーク');
    return true;
  }

  hbp() {
    this.walk(true);
  }

  private walk(hbp: boolean) {
    const b = this.batter;
    const bs = this.batStat(b.id);
    bs.PA++;
    const ps = this.pitStat();
    if (hbp) { bs.HBP++; ps.HBP++; } else { bs.BB++; ps.BB++; }
    // force advance
    const runs: string[] = [];
    const nb = [...this.s.bases];
    if (nb[0]) {
      if (nb[1]) {
        if (nb[2]) runs.push(nb[2]);
        nb[2] = nb[1];
      }
      nb[1] = nb[0];
    }
    nb[0] = b.id;
    this.s.bases = nb;
    this.s.resp[b.id] = this.def.pitcherId;
    this.addLog(`${b.name} ${hbp ? '死球' : '四球'}${runs.length ? '（押し出し）' : ''}`);
    bs.RBI += runs.length;
    this.scoreRuns(runs, true);
    this.nextBatter();
  }

  /** Intentional walk (申告敬遠) */
  intentionalWalk() {
    this.walk(false);
  }

  nextBatter() {
    this.off.idx = (this.off.idx + 1) % 9;
    this.s.balls = 0;
    this.s.strikes = 0;
    this.s.pitchesThisAB = 0;
  }

  recordOut(n: number) {
    const ps = this.pitStat();
    ps.OUTS += n;
    this.s.outs += n;
  }

  scoreRuns(ids: string[], earnedDefault = true) {
    if (!ids.length) return;
    const side = this.offSide;
    for (const id of ids) {
      this.s.score[side]++;
      const ln = this.off.line;
      ln[ln.length - 1] = (ln[ln.length - 1] ?? 0) + 1;
      this.batStat(id).R++;
      const respP = this.s.resp[id] ?? this.def.pitcherId;
      const ps = (this.def.pit[respP] ??= emptyPit());
      ps.R++;
      if (earnedDefault && !this.s.unearned.includes(id)) ps.ER++;
      delete this.s.resp[id];
      this.updateLeader(respP);
    }
  }

  private updateLeader(respP: string) {
    const { away, home } = this.s.score;
    const leader: Side | null = away > home ? 'away' : home > away ? 'home' : null;
    const rec = this.s.record;
    if (leader !== rec.leader) {
      if (leader) {
        const loser: Side = leader === 'away' ? 'home' : 'away';
        rec.potW![leader] = this.s[leader].pitcherId;
        rec.potL![loser] = respP;
      }
      rec.leader = leader;
    }
  }

  /** Apply a resolved ball-in-play outcome. */
  applyPlay(o: PlayOutcome) {
    const b = this.batter;
    const bs = this.batStat(b.id);
    const ps = this.pitStat();
    if (o.result === 'foul') {
      this.strike('foul');
      return;
    }
    bs.PA++;
    const isHit = ['single', 'double', 'triple', 'hr'].includes(o.result);
    if (o.result === 'sf') bs.SF++;
    else if (o.result === 'sac') bs.SH++;
    else bs.AB++;
    if (isHit) {
      bs.H++; ps.H++; this.off.H++;
      if (o.result === 'double') bs.D++;
      if (o.result === 'triple') bs.T++;
      if (o.result === 'hr') { bs.HR++; ps.HR++; }
    }
    if (o.result === 'dp' && !o.caught) bs.GDP++;
    if (o.errorBy) {
      this.def.E++;
      const fid = Object.entries(this.def.pos).find(([id, p]) => p === o.errorBy && this.isActive(this.def, id))?.[0];
      if (fid) { const fs = (this.def.bat[fid] ??= emptyBat()); fs.E++; }
    }
    // walk-off rule: in the bottom of the last+ inning only the winning run counts (except HR)
    let runs = o.runs;
    const last = this.s.half === 'bottom' && this.s.inning >= this.s.settings.innings;
    if (last && o.result !== 'hr') {
      const need = this.s.score.away - this.s.score.home + 1;
      if (need > 0 && runs.length > need) runs = runs.slice(0, need);
    }
    // set bases: remove runners who scored/out; responsibility for new runners
    const prevResp = { ...this.s.resp };
    this.s.bases = o.bases.map((id) => id);
    if (this.s.bases.includes(b.id)) {
      this.s.resp[b.id] = this.def.pitcherId;
      if (o.result === 'error' || o.result === 'fc') {
        if (o.result === 'error') this.s.unearned.push(b.id);
      }
    }
    for (const id of o.outPlayers) delete this.s.resp[id];
    void prevResp;
    const rbi = o.result === 'error' || o.result === 'dp' ? Math.min(o.rbi, runs.length) : runs.length;
    bs.RBI += rbi;
    this.recordOut(o.outs);
    this.scoreRuns(runs, o.earned);
    this.addLog(`${b.name} ${o.description}${runs.length ? `（${runs.length}点）` : ''}`);
    this.nextBatter();
  }

  isActive(tg: TeamGame, id: string): boolean {
    return (tg.order.includes(id) || tg.pitcherId === id) && !tg.removed.includes(id);
  }

  /** Steal attempt result */
  applySteal(runnerId: string, from: number, safe: boolean) {
    const bs = this.batStat(runnerId);
    this.s.bases[from - 1] = null;
    if (safe) {
      bs.SB++;
      if (from === 3) this.scoreRuns([runnerId]);
      else this.s.bases[from] = runnerId;
      this.addLog(`${this.p(runnerId).name} ${from === 3 ? 'ホームスチール成功' : `${from + 1}塁盗塁成功`}`);
    } else {
      bs.CS++;
      delete this.s.resp[runnerId];
      this.recordOut(1);
      this.addLog(`${this.p(runnerId).name} 盗塁失敗`);
    }
  }

  /** Pick-off (牽制) result */
  applyPickoff(base: number, out: boolean) {
    const id = this.s.bases[base - 1];
    if (!id) return;
    if (out) {
      this.s.bases[base - 1] = null;
      delete this.s.resp[id];
      this.recordOut(1);
      this.addLog(`牽制アウト！ ${this.p(id).name}`);
    }
  }

  /** Wild pitch / passed ball / balk: all runners advance one base (a passed-ball run is unearned) */
  advanceAll(reason: string) {
    const nb: (string | null)[] = [null, null, null];
    const runs: string[] = [];
    for (let b = 2; b >= 0; b--) {
      const id = this.s.bases[b];
      if (!id) continue;
      if (b === 2) runs.push(id); else nb[b + 1] = id;
    }
    this.s.bases = nb;
    this.addLog(reason);
    this.scoreRuns(runs, !reason.includes('捕逸'));
  }

  // ---------------- inning flow ----------------
  /** Returns true if half-inning ended. Call after each event. */
  checkHalfEnd(): boolean {
    if (this.checkWalkoff()) return true;
    if (this.s.outs < 3) return false;
    // left on base
    this.off.LOB += this.s.bases.filter(Boolean).length;
    this.endHalf();
    return true;
  }

  checkWalkoff(): boolean {
    const s = this.s;
    if (s.over) return true;
    if (s.half === 'bottom' && s.inning >= s.settings.innings && s.score.home > s.score.away) {
      this.finish('home', true);
      return true;
    }
    return false;
  }

  private endHalf() {
    const s = this.s;
    s.outs = 0; s.balls = 0; s.strikes = 0; s.pitchesThisAB = 0;
    s.bases = [null, null, null];
    s.resp = {};
    s.unearned = [];
    if (s.half === 'top') {
      if (s.inning >= s.settings.innings && s.score.home > s.score.away) {
        // home doesn't need to bat
        this.s.home.line.push(-1);
        this.finish('home', false);
        return;
      }
      s.half = 'bottom';
      s.home.line.push(0);
    } else {
      if (s.inning >= s.settings.innings && s.score.home !== s.score.away) {
        this.finish(s.score.home > s.score.away ? 'home' : 'away', false);
        return;
      }
      if (s.inning >= s.settings.extraLimit && s.score.home === s.score.away) {
        this.finish('tie', false);
        return;
      }
      s.inning++;
      s.half = 'top';
      s.away.line.push(0);
    }
    this.fixDefense();
  }

  /** Ensure the team taking the field has a real pitcher (after pinch-hitting for him). */
  fixDefense() {
    const tg = this.def;
    const cur = this.p(tg.pitcherId);
    if (!cur || !cur.isPitcher || tg.removed.includes(tg.pitcherId)) {
      const next = this.bestReliever(tg);
      if (next) this.changePitcher(next, true);
    }
    // any non-pitcher holding P (pinch hitter) -> pitcher replaces them in order
    for (const [id, pos] of Object.entries(tg.pos)) {
      if (pos === 'P' && id !== tg.pitcherId && tg.order.includes(id)) {
        const slot = tg.order.indexOf(id);
        if (!this.s.settings.dh) tg.order[slot] = tg.pitcherId;
        tg.removed.push(id);
        delete tg.pos[id];
      }
    }
  }

  finish(winner: Side | 'tie', walkoff: boolean) {
    const s = this.s;
    s.over = true;
    s.winner = winner;
    if (walkoff) s.walkoff = true;
    const rec = s.record;
    if (winner !== 'tie') {
      const loser: Side = winner === 'away' ? 'home' : 'away';
      let w = rec.potW![winner] ?? s[winner].pitcherId;
      const l = rec.potL![loser] ?? s[loser].pitcherId;
      // starters need 5 innings (in 9-inning games) for the win
      const wt = s[winner];
      if (w === wt.starterId && s.settings.innings >= 9 && (wt.pit[w]?.OUTS ?? 0) < 15) {
        const rel = wt.pitcherOrder.filter((id) => id !== w).sort((a, b) => (wt.pit[b]?.OUTS ?? 0) - (wt.pit[a]?.OUTS ?? 0))[0];
        if (rel) w = rel;
      }
      rec.winP = w; rec.loseP = l;
      (s[winner].pit[w] ??= emptyPit()).W++;
      (s[loser].pit[l] ??= emptyPit()).L++;
      const fin = s[winner].pitcherId;
      const margin = Math.abs(s.score.away - s.score.home);
      if (fin !== w && margin <= 3 && (s[winner].pit[fin]?.OUTS ?? 0) >= 1) {
        rec.saveP = fin;
        s[winner].pit[fin].SV++;
      }
    }
    for (const side of ['away', 'home'] as Side[]) {
      const tg = s[side];
      if (tg.pitcherOrder.length === 1) {
        const ps = tg.pit[tg.starterId];
        if (ps) {
          ps.CG = 1;
          const other: Side = side === 'away' ? 'home' : 'away';
          if (s.score[other] === 0) ps.SHO = 1;
        }
      }
    }
    this.addLog(winner === 'tie' ? '引き分け' : `${s[winner].name} の勝利${walkoff ? '（サヨナラ）' : ''}`);
  }

  // ---------------- substitutions ----------------
  available(tg: TeamGame, ids: string[]): string[] {
    return ids.filter((id) => !tg.removed.includes(id) && !tg.order.includes(id) && id !== tg.pitcherId);
  }

  changePitcher(newId: string, auto = false) {
    const tg = this.def;
    const old = tg.pitcherId;
    if (newId === old) return;
    tg.removed.push(old);
    delete tg.pos[old];
    tg.pitcherId = newId;
    tg.pos[newId] = 'P';
    tg.pitcherOrder.push(newId);
    tg.bullpen = tg.bullpen.filter((id) => id !== newId);
    (tg.pit[newId] ??= emptyPit());
    const slot = tg.order.indexOf(old);
    if (slot >= 0) {
      tg.order[slot] = newId;
      tg.bat[newId] ??= emptyBat();
    }
    this.addLog(`${auto ? '' : '投手交代：'}${this.p(old).name} → ${this.p(newId).name}`);
  }

  bestReliever(tg: TeamGame, closer = false): string | undefined {
    const cands = this.available(tg, tg.bullpen).map((id) => this.p(id)).filter((p) => p.isPitcher);
    if (!cands.length) return undefined;
    const score = (p: Player) => (p.pit!.control + p.pit!.breaking + (p.pit!.velocity - 120) * 1.5) - p.fatigue * 1.2 + (closer && p.role === 'CL' ? 60 : 0) - (!closer && p.role === 'CL' ? 25 : 0);
    cands.sort((a, b) => score(b) - score(a));
    return cands[0].id;
  }

  /** Pinch hitter for the current batter */
  pinchHit(benchId: string, side: Side = this.offSide) {
    const tg = this.s[side];
    const slot = side === this.offSide ? this.off.idx % 9 : 0;
    const old = tg.order[slot];
    tg.order[slot] = benchId;
    tg.pos[benchId] = tg.pos[old] ?? 'DH';
    tg.removed.push(old);
    delete tg.pos[old];
    tg.bench = tg.bench.filter((id) => id !== benchId);
    tg.bat[benchId] ??= emptyBat();
    if (old === tg.pitcherId) {
      // pitcher removed: a new pitcher will be required on defense
      tg.pos[benchId] = 'P';
    }
    this.addLog(`代打：${this.p(old).name} → ${this.p(benchId).name}`);
  }

  pinchRun(base: number, benchId: string) {
    const tg = this.off;
    const old = this.s.bases[base - 1];
    if (!old) return;
    const slot = tg.order.indexOf(old);
    if (slot >= 0) tg.order[slot] = benchId;
    tg.pos[benchId] = tg.pos[old] ?? 'DH';
    if (old === tg.pitcherId) tg.pos[benchId] = 'P';
    tg.removed.push(old);
    delete tg.pos[old];
    tg.bench = tg.bench.filter((id) => id !== benchId);
    tg.bat[benchId] ??= emptyBat();
    this.s.bases[base - 1] = benchId;
    if (this.s.resp[old]) { this.s.resp[benchId] = this.s.resp[old]; delete this.s.resp[old]; }
    this.addLog(`代走：${this.p(old).name} → ${this.p(benchId).name}`);
  }

  /** Lineup consistency check used by tests and debug. */
  validate(): string[] {
    const errs: string[] = [];
    const s = this.s;
    for (const side of ['away', 'home'] as Side[]) {
      const tg = s[side];
      if (tg.order.length !== 9) errs.push(`${side} order length ${tg.order.length}`);
      if (new Set(tg.order).size !== 9) errs.push(`${side} duplicate in order`);
      for (const id of tg.order) if (tg.removed.includes(id)) errs.push(`${side} removed player batting ${id}`);
    }
    const onBase = s.bases.filter(Boolean) as string[];
    if (new Set(onBase).size !== onBase.length) errs.push('duplicate runner');
    for (const id of onBase) if (!this.off.order.includes(id) && id !== this.off.pitcherId) errs.push(`runner not in lineup ${id}`);
    if (s.outs > 3 || s.outs < 0) errs.push(`outs ${s.outs}`);
    if (s.balls > 3 || s.strikes > 2) errs.push(`count ${s.balls}-${s.strikes}`);
    const lineSum = (tg: TeamGame) => tg.line.filter((x) => x > 0).reduce((a, b) => a + b, 0);
    if (lineSum(s.away) !== s.score.away) errs.push('away line mismatch');
    if (lineSum(s.home) !== s.score.home) errs.push('home line mismatch');
    return errs;
  }
}
