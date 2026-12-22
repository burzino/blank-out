<script lang="ts">
  import { CHECKIN, PRODROMES, SLEEP, activityOf, checkinDone, hasSleep, hoursOf, labelOf, qualityOf, type Opt } from '../lib/catalog';
  import { dayKey } from '../lib/clinic';
  import { data, getDay, nowIso, saveDay } from '../lib/db.svelte';
  import { clock } from '../lib/episodes.svelte';
  import { formatHours, proposedHours, spokenHours, stepHours } from '../lib/sleep';
  import type { CheckIn, CheckInField } from '../lib/types';
  import { haptic, trySave } from '../lib/ui.svelte';
  import Chips from './Chips.svelte';
  import Icon from './Icon.svelte';

  // Check-in giornaliero: un tocco per riga, salvataggio immediato.
  // Senza `date` è il check-in di oggi: segue l'orologio, così dopo mezzanotte non si scrive sul giorno prima.
  let { date: dateProp }: { date?: string } = $props();
  const today = $derived(dayKey(clock.now));
  const date = $derived(dateProp ?? today);

  type Draft = Omit<CheckIn, 'at' | 'times'>;
  type SegKey = 'sleepQuality' | 'stress' | 'meals' | 'water' | 'caffeine' | 'activity';
  type FlagKey = 'alcohol' | 'sleepIrregular' | 'screens';

  let c = $state<Draft>({});
  let prodromes = $state<string[]>([]);
  // Ora in cui ogni campo è stato toccato: serve al modello per sapere se un fattore precede l'attacco
  let times: Partial<Record<CheckInField, string>> = {};
  let collapsed = $state(false);
  let prodOpen = $state(false);
  let infoOpen = $state(false);
  let loadedFor = '';
  // false se l'ultimo salvataggio è fallito: niente "Fatto" finché non riesce
  let saveOk = $state(true);
  let saveSeq = 0;
  // Ore scelte con − / + ma non ancora confermate: restano solo qui, non vengono salvate
  let draftHours = $state<number | null>(null);

  // Ricarica quando cambia la data
  $effect(() => {
    if (date === loadedFor) return;
    loadedFor = date;
    const stored = getDay(date)?.checkin;
    const { at: _at, exercise: _ex, times: savedTimes, ...saved } = stored ?? ({} as CheckIn);
    times = { ...savedTimes };
    // Il vecchio sì/no sul movimento diventa la scala a 4 livelli (salvato alla prossima modifica)
    // Il vecchio `sleep` (poco/giusto/troppo) resta com'è: le ore, quando ci sono, hanno la precedenza in lettura
    c = { ...saved, activity: activityOf(stored), sleepHours: hoursOf(stored), sleepQuality: qualityOf(stored) };
    draftHours = null;
    prodromes = [...(saved.prodromes ?? [])];
    collapsed = checkinDone(stored);
    prodOpen = prodromes.length > 0;
  });

  const current = $derived<CheckIn>({ ...c, at: '' });
  const done = $derived(checkinDone(current));
  const isToday = $derived(date === today);

  // Ore dormite: registrate, oppure proposte (ore abituali) finché la persona non conferma
  const hours = $derived(hoursOf(current));
  const shownHours = $derived(hours ?? draftHours ?? proposedHours(data.days, date));
  const oldSleep = $derived(hours === undefined && hasSleep(current) ? labelOf(CHECKIN.sleep, c.sleep ?? '').toLowerCase() : '');

  const ROWS: { key: SegKey; label: string; hint?: string; options: Opt[] }[] = [
    { key: 'sleepQuality', label: 'Come hai dormito?', options: CHECKIN.sleepQuality },
    { key: 'stress', label: 'Stress oggi', options: CHECKIN.stress },
    { key: 'meals', label: 'Pasti', options: CHECKIN.meals },
    { key: 'water', label: 'Acqua', options: CHECKIN.water },
    { key: 'caffeine', label: 'Caffè', options: CHECKIN.caffeine },
    {
      key: 'activity',
      label: 'Movimento',
      hint: 'Leggero: passeggiata, faccende. Moderato: camminata svelta, bici, nuoto tranquillo. Intenso: corsa, palestra, sport. Se non l’hai ancora fatto, puoi segnarlo stasera.',
      options: CHECKIN.activity
    }
  ];

  async function save(field?: CheckInField) {
    const at = nowIso();
    if (field) times[field] = at;
    const checkin: CheckIn = { ...c, prodromes: prodromes.length ? [...prodromes] : undefined, times: { ...times }, at };
    const seq = ++saveSeq;
    // Sempre sul giorno a cui appartengono i valori caricati
    const ok = await trySave(saveDay({ ...(getDay(loadedFor) ?? { date: loadedFor }), checkin }));
    if (seq === saveSeq) saveOk = ok; // conta solo il salvataggio più recente
  }

  function pick(key: SegKey, id: string) {
    haptic();
    (c as Record<SegKey, string | undefined>)[key] = c[key] === id ? undefined : id;
    if (c[key] === undefined) delete times[key];
    save(c[key] === undefined ? undefined : key);
  }

  function setHours(h: number | undefined) {
    haptic();
    c.sleepHours = h;
    if (h === undefined) delete times.sleepHours;
    save(h === undefined ? undefined : 'sleepHours');
  }

  // Prima della conferma − / + cambiano solo la proposta; dopo, correggono il valore registrato
  function step(dir: 1 | -1) {
    const next = stepHours(shownHours, dir);
    if (hours !== undefined) return setHours(next);
    haptic();
    draftHours = next;
  }

  function clearHours() {
    draftHours = shownHours;
    setHours(undefined);
  }

  // Chip sì/no: un chip mai toccato resta "non segnato" (vale "no" solo a check-in fatto, vedi flagOf in catalog.ts)
  function flip(key: FlagKey) {
    haptic();
    c[key] = !c[key];
    save(key);
  }

  async function finish() {
    haptic();
    if (!saveOk) {
      await save();
      if (!saveOk) return;
    }
    collapsed = true;
  }
</script>

<section class="card checkin" aria-labelledby="checkin-title">
  <div class="row head">
    <h2 id="checkin-title">{isToday ? 'Check-in di oggi' : 'Check-in del giorno'}</h2>
    <button
      type="button"
      class="info-btn"
      aria-label="Come e quando fare il check-in"
      aria-expanded={infoOpen}
      aria-controls="checkin-info"
      onclick={() => (infoOpen = !infoOpen)}
    ><Icon name="info" size={20} /></button>
    {#if done && saveOk}<span class="badge" aria-label="Check-in completato">Fatto ✓</span>{/if}
    {#if collapsed}
      <button type="button" class="btn link" aria-expanded="false" aria-controls="checkin-body" onclick={() => (collapsed = false)}>Modifica</button>
    {/if}
  </div>

  {#if infoOpen}
    <div id="checkin-info" class="info small">
      <p><strong>Quando</strong></p>
      <ul>
        <li><strong>Al mattino:</strong> quante ore hai dormito, come hai dormito (anche se a orari diversi dal solito) e, se ci sono, i segnali premonitori.</li>
        <li><strong>La sera:</strong> tutto il resto (stress, pasti, acqua, caffè, alcol, schermi, movimento), a giornata quasi finita.</li>
        <li>Se riesci a farlo una volta sola, meglio la sera.</li>
      </ul>
      <p><strong>Come</strong></p>
      <ul>
        <li>Rispondi solo a quello che sai: una riga vuota va bene, una risposta a caso no.</li>
        <li><strong>Ore dormite:</strong> bastano a occhio, a mezz’ora. Il numero proposto è il tuo solito: non viene registrato finché non tocchi “Conferma”. Con almeno {SLEEP.personalMinNights} notti l’app capisce da sola se per te sono poche o troppe.</li>
        <li><strong>Come hai dormito:</strong> conta la tua impressione. Si può dormire tanto e male, o poco e bene.</li>
        <li>Se di notte avevi mal di testa, segna comunque il sonno: quella notte non viene usata per cercare i fattori scatenanti, perché può averlo rovinato il dolore.</li>
        <li>Per il resto confronta con il tuo solito, non con l’ideale.</li>
        <li>Se oggi hai avuto un attacco, pensa a com’era la giornata <em>prima</em> del dolore. Pasti, acqua, caffè, stress, movimento (e gli altri fattori della giornata) segnati dopo l’inizio del dolore non vengono usati per cercare i fattori scatenanti di quel giorno (potrebbero essere conseguenze del dolore): se puoi, compilali prima.</li>
        <li>Puoi tornare a modificarlo quando vuoi: si salva da solo.</li>
      </ul>
    </div>
  {/if}

  {#if collapsed}
    <p class="small muted summary">Grazie! Ogni check-in ti aiuta a scoprire i tuoi fattori scatenanti.{#if !hasSleep(current)} Le ore di sonno non sono ancora registrate.{/if}</p>
  {:else}
    <div id="checkin-body" class="stack">
      <p class="small muted">Un tocco per riga, si salva da solo.</p>
      <div class="line" role="group" aria-labelledby="ci-hours">
        <span class="label" id="ci-hours">Quante ore hai dormito?</span>
        <div class="stepper" class:set={hours !== undefined}>
          <button type="button" class="btn step" aria-label="Mezz’ora in meno" disabled={shownHours <= SLEEP.minHours} onclick={() => step(-1)}>−</button>
          <div class="value" aria-live="polite" aria-atomic="true">
            <strong class="num" aria-hidden="true">{formatHours(shownHours)}</strong>
            <span class="sr">{spokenHours(shownHours)},</span>
            <span class="small">{hours !== undefined ? 'Registrate ✓' : 'Non registrate'}</span>
          </div>
          <button type="button" class="btn step" aria-label="Mezz’ora in più" disabled={shownHours >= SLEEP.maxHours} onclick={() => step(1)}>+</button>
        </div>
        {#if hours === undefined}
          {#if oldSleep}<span class="small muted">Avevi segnato “{oldSleep}”: resta valido finché non confermi le ore.</span>{/if}
          <button type="button" class="btn block" onclick={() => setHours(shownHours)}>Conferma {formatHours(shownHours)}</button>
        {:else}
          <button type="button" class="btn link clear" aria-label="Togli le ore dormite" onclick={clearHours}>Togli</button>
        {/if}
      </div>
      {#each ROWS as r (r.key)}
        <div class="line" role="group" aria-labelledby={'ci-' + r.key} aria-describedby={r.hint ? 'ci-hint-' + r.key : undefined}>
          <span class="label" id={'ci-' + r.key}>{r.label}</span>
          {#if r.hint}<span class="small muted" id={'ci-hint-' + r.key}>{r.hint}</span>{/if}
          <div class="seg">
            {#each r.options as o (o.id)}
              <button type="button" class="chip" aria-pressed={c[r.key] === o.id} onclick={() => pick(r.key, o.id)}>{o.label}</button>
            {/each}
          </div>
        </div>
      {/each}

      <div class="chips" role="group" aria-label="Oggi" aria-describedby="ci-hint-flags">
        <button type="button" class="chip" aria-pressed={!!c.alcohol} onclick={() => flip('alcohol')}>Alcol</button>
        <button type="button" class="chip" aria-pressed={!!c.sleepIrregular} onclick={() => flip('sleepIrregular')}>Sonno a orari diversi dal solito</button>
        <button type="button" class="chip" aria-pressed={!!c.screens} onclick={() => flip('screens')}>Molte ore di schermo / luce forte</button>
      </div>
      <span class="small muted" id="ci-hint-flags">Tocca solo se è successo: a check-in fatto, quello che non tocchi vale “no”.</span>

      <div class="prod">
        <button type="button" class="btn link toggle-prod" aria-expanded={prodOpen} aria-controls="ci-prodromes" onclick={() => (prodOpen = !prodOpen)}>
          Segnali premonitori?{prodromes.length ? ` (${prodromes.length})` : ''}
          <span aria-hidden="true">{prodOpen ? '▴' : '▾'}</span>
        </button>
        {#if prodOpen}
          <div id="ci-prodromes">
            <Chips options={PRODROMES} bind:value={prodromes} onchange={() => save('prodromes')} />
          </div>
        {/if}
      </div>

      <div class="row end">
        <button type="button" class="btn" class:primary={done} onclick={finish}>Fatto</button>
      </div>
    </div>
  {/if}
</section>

<style>
  .head h2 { margin: 0; font-size: 1.1rem; }
  .info-btn {
    margin-right: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    background: none;
    border: none;
    border-radius: 999px;
    color: var(--muted);
    cursor: pointer;
  }
  .info-btn[aria-expanded='true'] { color: var(--accent); }
  .info {
    margin: 4px 0 8px;
    padding: 10px 12px;
    border-radius: 12px;
    background: var(--surface-2);
  }
  .info p { margin: 6px 0 2px; }
  .info ul { margin: 0 0 4px; padding-left: 18px; }
  .info li { margin: 2px 0; }
  .badge {
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--i1);
    color: var(--on-i);
    font-size: 0.85rem;
    font-weight: 600;
  }
  .summary { margin: 8px 0 0; }
  .line { display: flex; flex-direction: column; gap: 6px; }
  /* Va a capo solo se le parole non ci stanno (4 opzioni con testo grande a 360px) */
  .seg { display: flex; flex-wrap: wrap; }
  .seg .chip { min-height: 44px; flex: 1 1 0; min-width: min-content; }
  .stepper {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px;
    border: 1px dashed var(--muted);
    border-radius: var(--radius-sm);
  }
  .stepper.set { border: 1px solid var(--accent); }
  .step { flex: none; min-width: 52px; min-height: 52px; padding: 0; font-size: 1.5rem; }
  .value { flex: 1; min-width: 0; display: flex; flex-direction: column; text-align: center; color: var(--muted); }
  .value strong { font-size: 1.3rem; line-height: 1.2; }
  .set .value strong { color: var(--text); }
  .set .value .small { color: var(--accent); }
  .clear { align-self: flex-end; }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .toggle-prod { padding-left: 0; display: inline-flex; gap: 6px; align-items: center; }
  .end { justify-content: flex-end; }
</style>
