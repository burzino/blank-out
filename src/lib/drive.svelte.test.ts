// Protezione dei backup su Drive, con un Google finto (login e file in memoria).
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./config', () => ({ GOOGLE_CLIENT_ID: 'test' }));

// ---- Google finto ----
let files: { id: string; name: string; modifiedTime: string; content: string }[] = [];
let uploads = 0;
let online = true;
let nextId = 1;

async function fakeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!online) throw new TypeError('Failed to fetch');
  const u = new URL(url);
  const id = u.pathname.match(/\/files\/(.+)$/)?.[1];
  if (u.pathname.startsWith('/upload/')) {
    uploads++;
    const [meta, content] = String(init.body).split('\r\n').filter((x) => x.startsWith('{'));
    let f = files.find((x) => x.id === id);
    if (!f) files.push((f = { id: 'f' + nextId++, name: JSON.parse(meta).name, modifiedTime: '', content: '' }));
    f.content = content;
    f.modifiedTime = new Date().toISOString();
    return Response.json({ id: f.id });
  }
  if (u.pathname.endsWith('/about')) return Response.json({});
  if (init.method === 'DELETE') return Response.json({});
  if (id) return new Response(files.find((x) => x.id === id)!.content);
  return Response.json({ files: files.map(({ content: _c, ...f }) => f) });
}

const store = new Map<string, string>();
const listeners = new Map<string, () => void>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
vi.stubGlobal('document', { visibilityState: 'hidden', addEventListener: (n: string, f: () => void) => listeners.set(n, f), documentElement: { dataset: {} }, querySelector: () => null });
vi.stubGlobal('window', {
  addEventListener: () => {},
  google: {
    accounts: {
      oauth2: {
        initTokenClient: (c: { callback: (r: object) => void }) => ({ requestAccessToken: () => c.callback({ access_token: 't', expires_in: 3600 }) }),
        revoke: (_t: string, done: () => void) => done()
      }
    }
  }
});
vi.stubGlobal('fetch', vi.fn(fakeFetch));

const { data, deleteEpisode, loadAll, newEpisode, saveEpisode, wipeAll } = await import('./db.svelte');
const { applyRestore, disconnect, drive, enableAutoBackup, holdForWipe, listBackups, restore, resumeWithLocalData, startAutoBackup } = await import('./drive.svelte');

const PW = 'password-di-prova';
/** Fa scattare l'invio automatico (app in background) e aspetta che si calmi tutto. */
async function autoSend() {
  await new Promise((r) => setTimeout(r, 5)); // l'effetto che osserva i dati
  listeners.get('visibilitychange')!();
  await vi.waitFor(() => expect(drive.syncing).toBe(false));
  await new Promise((r) => setTimeout(r, 20));
  await vi.waitFor(() => expect(drive.syncing).toBe(false));
}
const mainContent = () => files.find((f) => f.name === 'blank-out-backup.enc.json')?.content;
const wipe = async () => {
  holdForWipe();
  await wipeAll();
};

/** Dispositivo con un episodio e il backup attivo, già su Drive. */
async function activeDevice() {
  await saveEpisode(newEpisode({ id: 'buono' }));
  expect(await enableAutoBackup(PW)).toBe('attivo');
  expect(files).toHaveLength(2);
  uploads = 0;
}

beforeEach(async () => {
  online = true;
  await disconnect();
  await wipeAll();
  await loadAll();
  startAutoBackup();
  files = [];
  uploads = 0;
});
afterEach(() => vi.clearAllMocks());

describe('attivazione', () => {
  it('con backup già su Drive non invia nulla e aspetta la scelta', async () => {
    await activeDevice();
    const good = mainContent();
    await disconnect(); // "telefono nuovo", con dati diversi
    await wipeAll();
    await saveEpisode(newEpisode({ id: 'altro' }));
    expect(await enableAutoBackup('altra-password')).toBe('scelta');
    await saveEpisode(newEpisode({ id: 'altro2' }));
    await autoSend();
    expect(uploads).toBe(0);
    expect(mainContent()).toBe(good);
    expect(JSON.parse(store.get('blankout.drive')!).hold).toBe('scelta'); // resta anche riaprendo l'app

    expect(await resumeWithLocalData()).toBe(true);
    expect(drive.hold).toBeNull();
    expect(mainContent()).not.toBe(good);
  });

  it('ripristinando il backup esistente si riprende con quei dati, senza inviare', async () => {
    await activeDevice();
    await disconnect();
    await wipeAll();
    expect(await enableAutoBackup('altra-password')).toBe('scelta');
    const [f] = await listBackups();
    await applyRestore(await restore(f.id, PW));
    await autoSend();
    expect(data.episodes.map((e) => e.id)).toEqual(['buono']);
    expect(drive.hold).toBeNull();
    expect(uploads).toBe(0);
    await saveEpisode(newEpisode({ id: 'nuovo' }));
    await autoSend();
    expect(uploads).toBe(2);
  });

  it('non si attiva se non può controllare cosa c’è su Drive', async () => {
    online = false;
    await expect(enableAutoBackup(PW)).rejects.toThrow('Connessione assente');
    expect(drive.enabled).toBe(false);
  });
});

describe('cancella tutti i dati', () => {
  it('sospende il backup, anche se poi si registra qualcosa', async () => {
    await activeDevice();
    const good = mainContent();
    await wipe();
    await autoSend();
    await saveEpisode(newEpisode({ id: 'dopo' }));
    await autoSend();
    expect(drive.hold).toBe('cancellati');
    expect(uploads).toBe(0);
    expect(mainContent()).toBe(good);
    expect(await resumeWithLocalData()).toBe(true);
    await saveEpisode(newEpisode({ id: 'dopo2' }));
    await autoSend();
    expect(uploads).toBe(4); // la scelta e poi di nuovo in automatico
  });
});

describe('diario vuoto', () => {
  it('non sostituisce mai da solo un backup esistente', async () => {
    await activeDevice();
    await deleteEpisode('buono');
    await autoSend();
    expect(drive.hold).toBe('vuoto');
    expect(uploads).toBe(0);
  });

  it('un’eliminazione annullata subito non sospende nulla', async () => {
    await activeDevice();
    const before = JSON.parse(JSON.stringify(data.episodes[0]));
    await deleteEpisode('buono');
    await new Promise((r) => setTimeout(r, 5));
    await saveEpisode(before);
    await autoSend();
    expect(drive.hold).toBeNull();
    expect(uploads).toBe(2);
  });

  it('vale anche con Google da ricollegare', async () => {
    await activeDevice();
    drive.needsReauth = true;
    await deleteEpisode('buono');
    await autoSend();
    expect(drive.hold).toBe('vuoto');
  });

  it('un dispositivo aggiornato da una versione vecchia (senza impronta) prima controlla Drive', async () => {
    await activeDevice();
    drive.syncedHash = undefined;
    await deleteEpisode('buono');
    await autoSend();
    expect(drive.hold).toBe('vuoto');
    expect(uploads).toBe(0);
  });
});
