import { describe, expect, it } from 'vitest';
import { parseCsv, parseMed, parseMigraineBuddy } from './migraineBuddy';

// Righe inventate: mai incollare qui un'esportazione reale
const SAMPLE = `"Data","Intervallo di Tempo","Descrizione","Annotazioni"
"Nessun evento in corso registrato durante questo periodo.","","",""

"#","Iniziato","Durato","Offset UTC di inizio (min)","Offset UTC di fine (min)","Geohash","Tipi di attacco","Sito d’attacco","Livello di Dolore","Attività Affette","Potenziali Cause Scatenanti","Sintomi","Sintomo più fastidioso","Sintomi Premonitori","Localizzazioni del Dolore","Farmaco efficace","Farmaco di una certa efficacia","Farmaco inefficace","Farmaco non sicuro","Metodi di sollievo efficaci non basati su farmaci","Metodi di sollievo di una certa efficacia non basati su farmaci","Metodi di sollievo inefficaci non basati su farmaci","Metodi di sollievo non sicuri non basati su farmaci","Annotazioni"
"1","15/01/24 08:00","2h 30m","60","60","s000","Non so ancora","Al lavoro","2","Non affetto","Nessuna idea","Nessuno","","No","Parte Posteriore Sinistra della Testa (in alto), Nuca Sinistra","","","","1x Naproxen 500mg Compressa","","","","Nessun sollievo",""
"2","04/07/24 18:00","1h 15m","120","120","s000","Emicrania","In viaggio","7","Attività rallentate","Saltato un pasto, Dormito troppo","Dolore pulsante, Dolore lancinante, Nausea, Dolore al collo, Formicolio","","Sbadigli","Parte Posteriore Sinistra del Collo, Tempia Destra, Occhio Sinistro","","1x Rizatriptan Orale","2x Paracetamolo Orale","","Riposo","","","","una nota, con ""virgolette"""
`;

describe('parseCsv', () => {
  it('gestisce virgolette, virgole e a capo nei campi', () => {
    expect(parseCsv('a,"b,c","d""e"\r\n"f\ng",h')).toEqual([['a', 'b,c', 'd"e'], ['f\ng', 'h']]);
  });
});

describe('parseMed', () => {
  it('normalizza nome, classe e dose', () => {
    expect(parseMed('1x Ibuprofen 400mg Compressa')).toEqual({ name: 'Ibuprofene', cls: 'fans', dose: '400 mg' });
    expect(parseMed('2x Sumatriptan 50mg')).toEqual({ name: 'Sumatriptan', cls: 'triptano', dose: '2 × 50 mg' });
    expect(parseMed('1x Diclofenac Orale')).toEqual({ name: 'Diclofenac', cls: 'fans', dose: undefined });
    expect(parseMed('1x Magnesio')).toEqual({ name: 'Magnesio', cls: 'altro', dose: undefined });
  });
});

describe('parseMigraineBuddy', () => {
  const { episodes, skippedRows } = parseMigraineBuddy(SAMPLE);

  it('legge solo la tabella degli attacchi', () => {
    expect(episodes).toHaveLength(2);
    expect(skippedRows).toBe(0);
  });

  it('converte ora locale + offset UTC e durata', () => {
    expect(episodes[0].start).toBe('2024-01-15T07:00:00.000Z');
    expect(episodes[0].end).toBe('2024-01-15T09:30:00.000Z');
    expect(episodes[1].start).toBe('2024-07-04T16:00:00.000Z');
  });

  it('mappa zone, lato, sintomi, trigger e disabilità', () => {
    const [a, b] = episodes;
    expect(a.locations).toEqual(['occipitale']);
    expect(a.side).toBe('sinistro');
    expect(a.symptoms).toEqual([]);
    expect(a.triggers).toEqual([]);
    expect(a.disability).toBe('nessuna');
    expect(b.locations.sort()).toEqual(['nucale', 'orbitale', 'temporale']);
    expect(b.side).toBe('bilaterale');
    expect(b.quality).toEqual(['pulsante', 'trafittivo']);
    expect(b.symptoms).toEqual(['nausea', 'cervicalgia']);
    expect(b.triggers).toEqual(['digiuno', 'sonno_eccessivo']);
    expect(b.disability).toBe('ridotta');
    expect(b.intensity).toBe(7);
  });

  it('registra i farmaci con la loro efficacia', () => {
    expect(episodes[0].meds.map((m) => [m.name, m.efficacy])).toEqual([['Naprossene', undefined]]);
    expect(episodes[1].meds.map((m) => [m.name, m.efficacy, m.dose])).toEqual([
      ['Rizatriptan', 'parziale', undefined],
      ['Paracetamolo', 'nessuna', '2 ×']
    ]);
    expect(episodes[1].meds[0].time).toBe(episodes[1].start);
  });

  it('mette nelle note ciò che non ha un campo dedicato', () => {
    expect(episodes[0].notes).toBe('');
    expect(episodes[1].notes).toContain('Tipo (Migraine Buddy): Emicrania');
    expect(episodes[1].notes).toContain('Altri sintomi: Formicolio');
    expect(episodes[1].notes).toContain('Segnali premonitori: Sbadigli');
    expect(episodes[1].notes).toContain('Sollievo senza farmaci: Riposo');
    expect(episodes[1].notes).toContain('una nota, con "virgolette"');
  });

  it('rifiuta file non riconosciuti', () => {
    expect(() => parseMigraineBuddy('a,b\n1,2')).toThrow();
  });
});
