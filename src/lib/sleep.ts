// Sonno del check-in: dalle ore dormite (o dal vecchio poco/giusto/troppo) alla categoria usata da modelli, coach e report.
// Leggere il sonno SEMPRE da qui (e da hoursOf / qualityOf / hasSleep in catalog.ts), mai dai campi grezzi.
import { SLEEP, THRESHOLDS, hoursOf } from './catalog';
import { addDays, dayKey, keyToDate, median } from './clinic';
import type { CheckIn, DayInfo, Episode } from './types';

export type SleepCategory = 'poco' | 'ok' | 'troppo';
type Night = { date: string; hours: number };

/** Notti con ore registrate, in ordine di data. */
export function sleepNights(days: DayInfo[]): Night[] {
  const out: Night[] = [];
  for (const d of days) {
    const hours = hoursOf(d.checkin);
    if (hours !== undefined) out.push({ date: d.date, hours });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Ore abituali: mediana delle notti PRECEDENTI a `date` nella finestra recente (mai la notte stessa né il futuro). */
export function usualSleep(nights: Night[], date: string, minNights: number = SLEEP.personalMinNights): number | null {
  const from = addDays(date, -SLEEP.windowDays);
  const hours: number[] = [];
  for (let i = nights.length - 1; i >= 0 && nights[i].date >= from; i--) if (nights[i].date < date) hours.push(nights[i].hours);
  return hours.length >= minNights ? median(hours) : null;
}

/** Categoria della notte. `usual` = ore abituali, null se le notti registrate non bastano (→ soglie generali).
 *  Senza ore vale il vecchio campo `sleep`; undefined = sonno non segnato. */
export function sleepCategory(c: CheckIn | undefined, usual: number | null = null): SleepCategory | undefined {
  const h = hoursOf(c);
  if (h === undefined) return c?.sleep === 'poco' || c?.sleep === 'ok' || c?.sleep === 'troppo' ? c.sleep : undefined;
  if (h < SLEEP.alwaysShortBelow) return 'poco';
  if (usual === null) return h < SLEEP.shortBelow ? 'poco' : h > SLEEP.longAbove ? 'troppo' : 'ok';
  return h <= usual - SLEEP.personalDelta ? 'poco' : h >= usual + SLEEP.personalDelta ? 'troppo' : 'ok';
}

/** Lettore per tutto il diario: categoria di ogni giorno rispetto alle notti che lo precedono. */
export function sleepReader(days: DayInfo[]): (d: DayInfo) => SleepCategory | undefined {
  const nights = sleepNights(days);
  return (d) => sleepCategory(d.checkin, hoursOf(d.checkin) === undefined ? null : usualSleep(nights, d.date));
}

/** Valore proposto dallo stepper: ore abituali arrotondate alla mezz'ora (bastano poche notti), altrimenti 7,5. */
export function proposedHours(days: DayInfo[], date: string): number {
  const u = usualSleep(sleepNights(days), date, SLEEP.proposeMinNights);
  return u === null ? SLEEP.defaultHours : Math.round(u / SLEEP.step) * SLEEP.step;
}

export const stepHours = (h: number, dir: 1 | -1) => Math.min(SLEEP.maxHours, Math.max(SLEEP.minHours, h + dir * SLEEP.step));

/** "7,5 ore" */
export const formatHours = (h: number) => `${h.toLocaleString('it-IT', { maximumFractionDigits: 1 })} ${h === 1 ? 'ora' : 'ore'}`;

/** "7 ore e mezza": per gli screen reader. */
export function spokenHours(h: number): string {
  const whole = Math.floor(h);
  if (h - whole !== 0.5) return formatHours(h);
  return whole === 0 ? 'mezz’ora' : `${whole} ${whole === 1 ? 'ora' : 'ore'} e mezza`;
}

/** L'attacco era attivo in un momento qualsiasi della notte prima del giorno `date` (22:00 → 06:00)?
 *  Allora il sonno di quella notte può essere una conseguenza del dolore. */
export function attackInNight(e: Episode, date: string, now: Date): boolean {
  const from = keyToDate(addDays(date, -1)).setHours(SLEEP.nightFromHour, 0, 0, 0);
  const to = keyToDate(date).setHours(SLEEP.nightToHour, 0, 0, 0);
  const start = new Date(e.start).getTime();
  // Episodio mai chiuso: oltre le 72 ore è quasi certamente dimenticato aperto, non un attacco ancora in corso
  const rawEnd = e.end ? new Date(e.end).getTime() : Math.min(now.getTime(), start + THRESHOLDS.stuckEpisodeHours * 3600000);
  const end = rawEnd >= start ? rawEnd : start;
  return start < to && (end > from || start >= from);
}

/** Giorni (chiavi) la cui notte precedente è stata toccata da un attacco. */
export function attackNights(episodes: Episode[], from: string, to: string, now: Date): Set<string> {
  const out = new Set<string>();
  for (const e of episodes) {
    const s = new Date(e.start).getTime();
    if (Number.isNaN(s)) continue;
    let k = dayKey(e.start);
    if (k < from) k = from;
    // Dal giorno d'inizio in poi le notti toccate sono consecutive (la prima può essere quella successiva)
    for (let first = true; k <= to; k = addDays(k, 1), first = false) {
      if (attackInNight(e, k, now)) out.add(k);
      else if (!first) break;
    }
  }
  return out;
}
