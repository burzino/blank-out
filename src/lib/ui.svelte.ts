import { settings } from './settings.svelte';

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => unknown };
}

export const toasts = $state<Toast[]>([]);
let nextId = 1;

export function toast(text: string, action?: Toast['action'], ms = 6000) {
  const t = { id: nextId++, text, action };
  toasts.push(t);
  setTimeout(() => dismiss(t.id), ms);
  return t.id;
}

export function dismiss(id: number) {
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

// ---- Salvataggi ----
export const SAVE_ERROR =
  'Non riesco a salvare su questo dispositivo: chiudendo l’app potresti perdere le ultime modifiche. Libera un po’ di spazio e riprova, oppure esporta un backup da Altro → Backup.';
let saveErrorToast = 0;

/**
 * Attende una scrittura del diario: true se è riuscita. Se fallisce avvisa e restituisce false, senza lanciare.
 * Un solo avviso alla volta: finché è visibile, altri errori (autosalvataggio) non ne aggiungono.
 */
export async function trySave(write: Promise<unknown>): Promise<boolean> {
  try {
    await write;
    return true;
  } catch (e) {
    console.error('Salvataggio non riuscito', e);
    if (!toasts.some((t) => t.id === saveErrorToast)) saveErrorToast = toast(SAVE_ERROR, undefined, 12000);
    return false;
  }
}

/** Azione di un toast ("Annulla"): può scrivere sul diario, quindi gli errori passano dallo stesso avviso. */
export async function runToastAction(t: Toast) {
  dismiss(t.id);
  await trySave((async () => t.action?.run())());
}

export function haptic(ms = 10) {
  if (settings.haptics && 'vibrate' in navigator) navigator.vibrate(ms);
}
