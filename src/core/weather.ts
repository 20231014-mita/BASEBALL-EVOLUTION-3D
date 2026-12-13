// Weather & wind for a match. Decided once when the match is created (seeded, so a saved match
// resumes with the same conditions). Domes are always calm and dry.
import type { MatchSettings } from './match';
import { STADIUMS } from './field';
import { Rng } from './rng';

export type Weather = 'clear' | 'cloudy' | 'rain';
export const WEATHER_LABEL: Record<Weather, string> = { clear: '晴れ', cloudy: 'くもり', rain: '雨' };

/** speed in m/s; dir = direction the wind blows TOWARD, radians, 0 = toward center field, + = toward right field */
export interface Wind { speed: number; dir: number }

export interface Env { wind: { x: number; z: number }; wet: boolean }
export const CALM: Env = { wind: { x: 0, z: 0 }, wet: false };

export function rollConditions(seed: number, stadiumId: number): { weather: Weather; wind: Wind } {
  const st = STADIUMS[stadiumId] ?? STADIUMS[0];
  if (st.dome) return { weather: 'clear', wind: { speed: 0, dir: 0 } };
  const rng = new Rng((seed ^ 0x5eed1234) >>> 0);
  const r = rng.next();
  const weather: Weather = r < 0.62 ? 'clear' : r < 0.9 ? 'cloudy' : 'rain';
  const speed = Math.round(Math.max(0, rng.normal(2.6, 1.8)) * 10) / 10;
  return { weather, wind: { speed: Math.min(9, speed), dir: rng.range(-Math.PI, Math.PI) } };
}

/** Environment the batted-ball physics uses. */
export function envOf(s: Pick<MatchSettings, 'stadium' | 'weather' | 'wind' | 'noWind'>): Env {
  const st = STADIUMS[s.stadium] ?? STADIUMS[0];
  if (st.dome) return CALM;
  const ok = s.wind && Number.isFinite(s.wind.speed) && Number.isFinite(s.wind.dir) && !s.noWind;
  const w = ok ? { speed: Math.min(15, Math.max(0, s.wind!.speed)), dir: s.wind!.dir } : { speed: 0, dir: 0 };
  if (w.speed === 0) return { wind: { x: 0, z: 0 }, wet: s.weather === 'rain' };
  return { wind: { x: Math.sin(w.dir) * w.speed, z: -Math.cos(w.dir) * w.speed }, wet: s.weather === 'rain' };
}

/** Short label like "ライト方向 4.2m/s". */
export function windLabel(w: Wind | undefined, dome = false): string {
  if (dome) return 'ドーム（無風）';
  if (!w || w.speed < 0.5) return '無風';
  let a = w.dir;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  const deg = (a * 180) / Math.PI;
  let label: string;
  if (Math.abs(deg) <= 22.5) label = 'センター方向（追い風）';
  else if (deg > 22.5 && deg <= 67.5) label = 'ライト方向';
  else if (deg < -22.5 && deg >= -67.5) label = 'レフト方向';
  else if (deg > 67.5 && deg <= 135) label = '一塁方向';
  else if (deg < -67.5 && deg >= -135) label = '三塁方向';
  else label = '本塁方向（向かい風）';
  return `${label} ${w.speed.toFixed(1)}m/s`;
}
