import 'fake-indexeddb/auto';
import { forceCloseDatabase } from 'fake-indexeddb';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityOf } from './catalog';
import { addEpisodes, data, deleteEpisode, exportBackup, getDay, importBackup, isBackup, loadAll, newEpisode, saveEpisode, saveMedication, wipeAll } from './db.svelte';
import type { BackupFile } from './types';
import { SAVE_ERROR, runToastAction, toast, toasts, trySave } from './ui.svelte';

// Backup come lo scriveva una delle prime versioni: niente profile, customTriggers, days, né campi recenti
const OLD_BACKUP = JSON.stringify({
  app: 'blank-out',
  version: 1,
  exportedAt: '2024-02-01T10:00:00.000Z',
  episodes: [{ id: 'e1', start: '2024-01-15T07:00:00.000Z', end: '2024-01-15T09:30:00.000Z', intensity: 6, locations: ['frontale'], symptoms: ['nausea'], meds: [] }],
  medications: [{ id: 'm1', name: 'Paracetamolo', cls: 'paracetamolo' }],
  settings: { theme: 'light', reminderTime: '20:00' }
});
const oldBackup = (extra: object = {}) => ({ ...JSON.parse(OLD_BACKUP), ...extra }) as BackupFile;

/** Legge dal database con una connessione separata: conta solo ciò che è stato davvero scritto. */
async function stored(store: string): Promise<any[]> {
  const d = await openDB('blank-out');
  try {
    return await d.getAll(store);
  } finally {
    d.close();
  }
}

/** Fa fallire le prossime scritture come quando manca spazio. */
const failWrites = () =>
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new DOMException('spazio esaurito', 'QuotaExceededError');
  });

beforeEach(async () => {
  await wipeAll();
  toasts.length = 0;
});
afterEach(() => void vi.restoreAllMocks());

describe('importBackup', () => {
  it('carica un backup vecchio, riempiendo i campi che mancano', async () => {
    const b = oldBackup();
    expect(isBackup(b)).toBe(true);
    await importBackup(b);
    expect(data.episodes).toHaveLength(1);
    expect(data.episodes[0]).toMatchObject({ id: 'e1', intensity: 6, locations: ['frontale'], triggers: [], autonomic: [], aura: [], redFlags: [], notes: '' });
    expect(data.medications.map((m) => m.name)).toEqual(['Paracetamolo']);
    expect(data.days).toEqual([]);
    expect(data.prophylaxis).toEqual([]);
    expect(data.questionnaires).toEqual([]);
    expect(data.customTriggers).toEqual([]);
    expect(data.profile).toEqual({});
  });

  it('conserva i check-in vecchi, con il movimento sì/no', async () => {
    const at = '2024-01-20T20:00:00.000Z';
    await importBackup(
      oldBackup({
        days: [
          { date: '2024-01-20', checkin: { sleep: 'ok', stress: 'basso', exercise: true, at } },
          { date: '2024-01-21', checkin: { sleep: 'poco', stress: 'alto', exercise: false, at } }
        ]
      })
    );
    expect(getDay('2024-01-20')?.checkin).toEqual({ sleep: 'ok', stress: 'basso', exercise: true, at });
    expect(activityOf(getDay('2024-01-20')?.checkin)).toBe('moderata');
    expect(activityOf(getDay('2024-01-21')?.checkin)).toBe('nessuna');
  });

  it('accetta un proxy $state (ripristino da Google Drive)', async () => {
    const proxy = $state(oldBackup({ days: [{ date: '2024-01-20', headacheFree: true }], customTriggers: ['Vento'] }));
    expect(() => structuredClone(proxy)).toThrow(); // davvero un proxy: IndexedDB lo rifiuterebbe
    await importBackup(proxy);
    expect(data.episodes.map((e) => e.id)).toEqual(['e1']);
    expect((await stored('days'))[0]).toEqual({ date: '2024-01-20', headacheFree: true });
    expect(data.customTriggers).toEqual(['Vento']);
  });

  it('se il file è danneggiato non tocca i dati presenti', async () => {
    await saveEpisode(newEpisode({ id: 'mio' }));
    await expect(importBackup(oldBackup({ medications: [{ name: 'senza id' }] }))).rejects.toThrow();
    await loadAll();
    expect(data.episodes.map((e) => e.id)).toEqual(['mio']);
  });

  it('riporta gli stessi dati dopo esportazione e importazione', async () => {
    await importBackup(oldBackup({ customTriggers: ['Vento'], profile: { birthYear: 1980 } }));
    const file = JSON.parse(JSON.stringify(exportBackup({})));
    await wipeAll();
    expect(data.episodes).toEqual([]);
    await importBackup(file);
    expect(exportBackup({})).toEqual({ ...file, exportedAt: expect.any(String) });
  });
});

describe('scritture', () => {
  it('si risolvono a dati scritti e aggiornano subito la memoria', async () => {
    const p = saveEpisode(newEpisode({ id: 'a' }));
    expect(data.episodes.map((e) => e.id)).toEqual(['a']); // prima ancora della scrittura
    await p;
    expect((await stored('episodes')).map((e) => e.id)).toEqual(['a']);
    await deleteEpisode('a');
    expect(await stored('episodes')).toEqual([]);
  });

  it('propagano l’errore, lasciando il dato visibile in memoria', async () => {
    failWrites();
    await expect(saveEpisode(newEpisode({ id: 'a' }))).rejects.toThrow('spazio esaurito');
    await expect(addEpisodes([newEpisode({ id: 'b' })])).rejects.toThrow('spazio esaurito');
    expect(data.episodes.map((e) => e.id)).toEqual(['a']);
    expect(await stored('episodes')).toEqual([]);
  });

  it('riaprono la connessione se il browser l’ha chiusa', async () => {
    const open = vi.spyOn(IDBDatabase.prototype, 'transaction');
    await saveMedication({ id: 'm', name: 'Uno', cls: 'fans' });
    const conn = open.mock.contexts[0] as IDBDatabase;
    forceCloseDatabase(conn as never);
    await saveMedication({ id: 'n', name: 'Due', cls: 'fans' });
    expect(open.mock.contexts.at(-1)).not.toBe(conn);
    expect((await stored('medications')).map((m) => m.name)).toEqual(['Uno', 'Due']);
  });

  it('riprovano se la connessione è chiusa ma l’avviso non è ancora arrivato', async () => {
    const open = vi.spyOn(IDBDatabase.prototype, 'transaction');
    await saveMedication({ id: 'm', name: 'Uno', cls: 'fans' });
    (open.mock.contexts[0] as IDBDatabase).close(); // nessun evento "close"
    await saveMedication({ id: 'n', name: 'Due', cls: 'fans' });
    expect((await stored('medications')).map((m) => m.name)).toEqual(['Uno', 'Due']);
  });
});

describe('avviso di salvataggio fallito', () => {
  it('uno solo anche con molti errori di fila', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failWrites();
    const results = await Promise.all([1, 2, 3].map((i) => trySave(saveEpisode(newEpisode({ id: 'x' + i })))));
    expect(results).toEqual([false, false, false]);
    expect(toasts.map((t) => t.text)).toEqual([SAVE_ERROR]);
  });

  it('vale anche per "Annulla"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failWrites();
    toast('Eliminato', { label: 'Annulla', run: () => saveEpisode(newEpisode()) });
    await runToastAction(toasts[0]);
    expect(toasts.map((t) => t.text)).toEqual([SAVE_ERROR]);
  });
});
