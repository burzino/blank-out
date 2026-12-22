import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { weeklyGoals } from './advisor/coach';
import { forecast, riskFactorsToday } from './advisor/forecast';
import { buildTimeline, personalTriggers } from './advisor/triggers';
import type { AdvisorContext } from './advisor/types';
import { checkinSummary } from './analytics';
import { checkinDone, flagOf, hasSleep, hoursOf, qualityOf } from './catalog';
import { addDays } from './clinic';
import { attackInNight, formatHours, proposedHours, sleepCategory, sleepNights, sleepReader, spokenHours, stepHours, usualSleep } from './sleep';
import type { CheckIn, DayInfo, Episode } from './types';

const ep = (start: string, end: string | null): Episode => ({
  id: start, start, end, intensity: 6, locations: [], quality: [], symptoms: [], autonomic: [], aura: [], triggers: [],
  meds: [], redFlags: [], notes: '', createdAt: '', updatedAt: ''
});
const ctx = (episodes: Episode[], days: DayInfo[], now: string): AdvisorContext => ({
  episodes: [...episodes].reverse(), days, questionnaires: [], prophylaxis: [], medications: [], now: new Date(now)
});
/** n notti consecutive da `from` con le stesse ore. */
const nights = (from: string, n: number, sleepHours: number): DayInfo[] =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), checkin: { at: '', sleepHours } }));
const night = (date: string, c: Partial<CheckIn>): DayInfo => ({ date, checkin: { at: `${date}T08:00:00`, ...c } });

describe('lettura del sonno', () => {
  it('i dati vecchi contano ancora, senza inventare ore', () => {
    for (const s of ['poco', 'ok', 'troppo'] as const) expect(sleepCategory({ at: '', sleep: s })).toBe(s);
    expect(hoursOf({ at: '', sleep: 'poco' })).toBeUndefined();
    expect(sleepNights([night('2026-01-01', { sleep: 'ok' })])).toEqual([]);
  });

  it('le ore, se ci sono, hanno la precedenza sul campo vecchio', () => {
    expect(sleepCategory({ at: '', sleep: 'poco', sleepHours: 8 })).toBe('ok');
  });

  it('valori non validi: ignorati, senza errori', () => {
    for (const bad of ['8', NaN, Infinity, -1, 17, null, {}]) {
      const c = { at: '', sleepHours: bad, sleepQuality: 'boh', sleep: 'x' } as unknown as CheckIn;
      expect(hoursOf(c)).toBeUndefined();
      expect(qualityOf(c)).toBeUndefined();
      expect(sleepCategory(c)).toBeUndefined();
      expect(hasSleep(c)).toBe(false);
    }
    // Ore illeggibili ma campo vecchio valido: vale quello
    expect(sleepCategory({ at: '', sleepHours: 99, sleep: 'troppo' })).toBe('troppo');
    const days = [{ date: '2026-01-01', checkin: { at: 'x', sleepHours: 'tante', sleepQuality: 3 } as unknown as CheckIn }];
    expect(() => [forecast(ctx([], days, '2026-01-10T12:00:00')), checkinSummary(days, '2026-01-01', '2026-01-10')]).not.toThrow();
  });

  it('checkinDone: ore o campo vecchio + stress; la qualità è facoltativa e da sola non basta', () => {
    expect(checkinDone({ at: '', sleepHours: 7, stress: 'medio' })).toBe(true);
    expect(checkinDone({ at: '', sleepHours: 0, stress: 'medio' })).toBe(true);
    expect(checkinDone({ at: '', sleep: 'ok', stress: 'medio' })).toBe(true);
    expect(checkinDone({ at: '', sleepQuality: 'bene', stress: 'medio' })).toBe(false);
    expect(checkinDone({ at: '', sleepHours: 7 })).toBe(false);
    expect(flagOf({ at: '', sleepHours: 7, stress: 'medio' }, 'alcohol')).toBe(false);
  });
});

describe('soglie', () => {
  it('generali con poche notti: < 6 poco, > 9 troppo', () => {
    const cat = (h: number) => sleepCategory({ at: '', sleepHours: h });
    expect([0, 5.5, 6, 9, 9.5].map(cat)).toEqual(['poco', 'poco', 'ok', 'ok', 'troppo']);
  });

  it('personali: 6 ore sono poche per chi ne dorme 8, normali per chi ne dorme 6,5', () => {
    const six = night('2026-02-01', { sleepHours: 6 });
    const cat = (usual: number, n = 14) => sleepReader([...nights('2026-01-10', n, usual), six])(six);
    expect(cat(8)).toBe('poco');
    expect(cat(6.5)).toBe('ok');
    expect(cat(8, 13)).toBe('ok'); // 13 notti: ancora soglie generali
    expect(sleepCategory({ at: '', sleepHours: 8 }, 6.5)).toBe('troppo');
    expect(sleepCategory({ at: '', sleepHours: 10 }, 10)).toBe('ok');
  });

  it('minimo assoluto: sotto 5 ore è sempre poco', () => {
    expect(sleepCategory({ at: '', sleepHours: 4.5 }, 4.5)).toBe('poco');
    expect(sleepCategory({ at: '', sleepHours: 5 }, 4.5)).toBe('ok');
  });

  it('la mediana usa solo le notti precedenti nella finestra: niente futuro', () => {
    const d = '2026-06-01';
    const past = nights(addDays(d, -20), 20, 8);
    const future = nights(d, 40, 4);
    expect(usualSleep(sleepNights([...future, ...past]), d)).toBe(8);
    expect(usualSleep(sleepNights(nights(addDays(d, -90), 29, 8)), d)).toBeNull(); // più vecchie di 60 giorni
    // La categoria di una notte non cambia aggiungendo notti successive
    const six = night(d, { sleepHours: 6 });
    const all = [...past, six, ...nights(addDays(d, 1), 60, 5)];
    expect(sleepReader(all)(six)).toBe(sleepReader([...past, six])(six));
    expect(buildTimeline(ctx([], all, '2026-08-10T12:00:00')).exposure[20]!.sleep).toBe('poco');
  });

  it('stepper: proposta, limiti e testo', () => {
    expect(proposedHours([], '2026-06-01')).toBe(7.5);
    expect(proposedHours(nights('2026-05-20', 3, 6), '2026-06-01')).toBe(6);
    expect(stepHours(16, 1)).toBe(16);
    expect(stepHours(0, -1)).toBe(0);
    expect(stepHours(7.5, 1)).toBe(8);
    expect(formatHours(7.5)).toBe('7,5 ore');
    expect(formatHours(1)).toBe('1 ora');
    expect(spokenHours(7.5)).toBe('7 ore e mezza');
    expect(spokenHours(0.5)).toBe('mezz’ora');
  });
});

describe('notte con attacco', () => {
  const now = new Date('2026-03-20T12:00:00');
  const on = (start: string, end: string | null) => attackInNight(ep(start, end), '2026-03-10', now);
  it('attivo in un momento qualsiasi tra le 22 e le 6', () => {
    expect(on('2026-03-10T03:00:00', '2026-03-10T09:00:00')).toBe(true);
    expect(on('2026-03-09T15:00:00', '2026-03-09T23:00:00')).toBe(true);
    expect(on('2026-03-08T15:00:00', '2026-03-11T10:00:00')).toBe(true);
    expect(on('2026-03-09T15:00:00', '2026-03-09T21:30:00')).toBe(false);
    expect(on('2026-03-10T06:00:00', '2026-03-10T12:00:00')).toBe(false);
  });
  it('episodio mai chiuso: conta al massimo 72 ore', () => {
    expect(on('2026-03-08T15:00:00', null)).toBe(true);
    expect(on('2026-03-01T15:00:00', null)).toBe(false);
  });

  it('durata, qualità e orari non noti nei modelli; il resto e il check-in salvato restano', () => {
    const c: Partial<CheckIn> = { sleepHours: 4, sleepQuality: 'male', sleepIrregular: true, stress: 'medio', alcohol: true };
    const days = [night('2026-03-10', c), night('2026-03-12', c), { date: '2026-03-14', checkin: { at: '2026-03-14T08:00:00', sleep: 'poco' as const } }];
    const eps = [ep('2026-03-10T03:00:00', '2026-03-10T09:00:00'), ep('2026-03-13T23:00:00', '2026-03-14T04:00:00')];
    const tl = buildTimeline(ctx(eps, days, '2026-03-20T12:00:00'));
    const x = tl.exposure[0]!;
    expect([x.sleep, x.sleepHours, x.sleepQuality, x.sleepIrregular]).toEqual([undefined, undefined, undefined, undefined]);
    expect(tl.checkin[0]!.sleepHours).toBe(4);
    expect(tl.sleep[0]).toBe('poco');
    const y = tl.exposure[2]!;
    expect([y.sleep, y.sleepQuality, y.sleepIrregular, y.alcohol]).toEqual(['poco', 'male', true, true]);
    expect(tl.exposure[4]!.sleep).toBeUndefined(); // vale anche per i dati vecchi
  });

  it('un attacco notturno che rovina il sonno non insegna che dormire male scatena', () => {
    const eps: Episode[] = [];
    const days: DayInfo[] = [];
    let k = '2026-01-01';
    for (let i = 0; i < 150; i++, k = addDays(k, 1)) {
      const attack = i % 6 === 5;
      if (attack) eps.push(ep(`${k}T03:00:00`, `${k}T09:00:00`));
      days.push(night(k, { sleepHours: attack ? 4 : 7.5, sleepQuality: attack ? 'male' : 'bene', stress: 'medio' }));
    }
    const r = personalTriggers(ctx(eps, days, `${k}T12:00:00`));
    for (const id of ['sleep_poco', 'sleep_male']) expect(r.find((x) => x.id === id)!.exposedDays).toBe(0);
  });
});

describe('qualità del sonno nei modelli', () => {
  /** 150 giorni, ore sempre uguali: dormito male ogni 6 giorni, attacco il giorno stesso alle 15. */
  const data = (hoursBad = 7.5) => {
    const eps: Episode[] = [];
    const days: DayInfo[] = [];
    let k = '2026-01-01';
    for (let i = 0; i < 150; i++, k = addDays(k, 1)) {
      const bad = i % 6 === 5;
      if (bad) eps.push(ep(`${k}T15:00:00`, `${k}T20:00:00`));
      days.push(night(k, { sleepHours: bad ? hoursBad : 7.5, sleepQuality: bad ? 'male' : i % 2 ? 'cosi' : 'bene', stress: 'medio' }));
    }
    return { c: ctx(eps, days, `${k}T12:00:00`), k };
  };

  it('personalTriggers e forecast la imparano', () => {
    const { c, k } = data();
    const t = personalTriggers(c).find((x) => x.id === 'sleep_male')!;
    expect(t.rr).toBeGreaterThan(1.4);
    expect(t.basis).not.toBe('generale');
    expect(t.exposedDays).toBe(24);
    const past = c.days;
    const risk = (sleepQuality: CheckIn['sleepQuality']) => {
      c.days = [...past, night(k, { sleepHours: 7.5, sleepQuality, stress: 'medio' })];
      return forecast(c).today!;
    };
    expect(risk('male')).toBeGreaterThan(risk('bene') * 1.3);
    expect(risk('cosi')).toBeCloseTo(risk('bene'), 10);
  });

  it('niente doppio conteggio: le notti corte contano come sonno scarso, non come qualità', () => {
    const r = personalTriggers(data(4).c);
    expect(r.find((x) => x.id === 'sleep_male')!.exposedDays).toBe(0);
    expect(r.find((x) => x.id === 'sleep_poco')!.exposedDays).toBe(24);
  });

  it('fattori di oggi', () => {
    const d = [night('2026-04-01', { sleepHours: 5, sleepQuality: 'male' })];
    expect(riskFactorsToday(ctx([], d, '2026-04-01T12:00:00')).map((f) => f.id)).toEqual(expect.arrayContaining(['sleep_poco', 'sleep_male']));
  });
});

describe('obiettivi settimanali', () => {
  const now = '2026-04-05T20:00:00'; // domenica
  const goal = (days: DayInfo[], id: string, trigger: string) =>
    weeklyGoals(ctx([], days, now), [{ id: trigger, label: trigger, rr: 2, low: 1.2, high: 3, exposedDays: 20, basis: 'personale' }]).find((g) => g.id === id)!;
  it('check-in col solo sonno: non conta come giorno senza alcol', () => {
    const days = [
      night('2026-03-30', { sleepHours: 7 }),
      night('2026-03-31', { sleepHours: 7, stress: 'medio' }),
      night('2026-04-01', { sleepHours: 7, stress: 'medio', alcohol: true })
    ];
    expect(goal(days, 'alcol', 'alcohol').done).toBe(1);
  });
  it('sonno: ore giuste, non dormito male, orari regolari; vale anche il campo vecchio', () => {
    const days = [
      night('2026-03-30', { sleepHours: 7 }),
      night('2026-03-31', { sleepHours: 7, sleepQuality: 'male' }),
      night('2026-04-01', { sleepHours: 5 }),
      night('2026-04-02', { sleep: 'ok' }),
      night('2026-04-03', { sleepHours: 7, sleepIrregular: true })
    ];
    expect(goal(days, 'sonno', 'sleep_male').done).toBe(2);
  });
});

describe('report', () => {
  it('media solo sulle notti con ore, quota dormite male solo su quelle con qualità', () => {
    const days = [
      night('2026-03-01', { sleepHours: 6, sleepQuality: 'male', stress: 'alto' }),
      night('2026-03-02', { sleepHours: 8, sleepQuality: 'bene' }),
      night('2026-03-03', { sleep: 'poco', stress: 'alto' })
    ];
    const r = checkinSummary(days, '2026-03-01', '2026-03-10');
    expect([r.hoursAvg, r.hoursN, r.badSleep, r.qualityN, r.sleepN, r.done]).toEqual([7, 2, 0.5, 2, 3, 2]);
    expect(checkinSummary([], '2026-03-01', '2026-03-10').hoursAvg).toBeNull();
  });
});

describe('promemoria del mattino', () => {
  const show = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    show.mockClear();
    const N = { permission: 'granted' };
    vi.stubGlobal('window', { Notification: N });
    vi.stubGlobal('Notification', N);
    vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ showNotification: show }) } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const run = async (checkin?: Partial<CheckIn>) => {
    const { data } = await import('./db.svelte');
    const { settings } = await import('./settings.svelte');
    const { checkMorningReminder } = await import('./reminders');
    data.ready = true;
    data.days = checkin ? [night('2026-04-01', checkin)] : [];
    settings.morningReminderEnabled = true;
    settings.lastMorningReminderDate = '2026-04-01-prima';
    try {
      checkMorningReminder(new Date('2026-04-01T09:00:00'));
    } catch {} // applySettings usa document, assente nei test
    return settings.lastMorningReminderDate === '2026-04-01';
  };
  it('parte se mancano le ore, anche con la sola qualità; non parte con ore o campo vecchio', async () => {
    expect(await run()).toBe(true);
    expect(await run({ sleepQuality: 'male' })).toBe(true);
    expect(await run({ sleepHours: 7 })).toBe(false);
    expect(await run({ sleep: 'ok' })).toBe(false);
  });
});
