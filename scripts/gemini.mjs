// Trascrive una ricetta da screenshot o da testo usando l'API di Google Gemini.
// Serve il secret GEMINI_API_KEY (chiave gratuita da https://aistudio.google.com/apikey).
// Facoltativo: la variabile GEMINI_MODEL per scegliere un modello diverso.

const KEY = process.env.GEMINI_API_KEY?.trim();
// Se un modello è sovraccarico o non disponibile si passa al successivo
const MODELLI = [...new Set([process.env.GEMINI_MODEL?.trim(), 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash'].filter(Boolean))];

export const aiDisponibile = !!KEY;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    e_ricetta: { type: 'BOOLEAN' },
    titolo: { type: 'STRING' },
    categoria: { type: 'STRING' },
    tag: { type: 'ARRAY', items: { type: 'STRING' } },
    ingredienti: { type: 'ARRAY', items: { type: 'STRING' } },
    procedimento: { type: 'ARRAY', items: { type: 'STRING' } },
    tempo: { type: 'STRING' },
    porzioni: { type: 'STRING' },
    note: { type: 'STRING' },
  },
  required: ['e_ricetta', 'titolo', 'ingredienti', 'procedimento'],
};

function istruzioni(categorie) {
  return `Sei un assistente che trascrive ricette di cucina per un ricettario di famiglia.
Dal materiale che segue (screenshot e/o testo) estrai la ricetta e rispondi SOLO con un oggetto JSON con questi campi:
- e_ricetta: true se contiene davvero una ricetta, altrimenti false
- titolo: nome del piatto, breve e chiaro (es. "Torta di mele della nonna")
- categoria: esattamente una tra ${JSON.stringify(categorie)}, oppure "" se nessuna è adatta
- tag: da 0 a 5 etichette brevi in minuscolo (ingrediente principale, caratteristiche come "veloce", "senza forno", "vegetariana")
- ingredienti: un elemento per ingrediente, con la quantità davanti se presente (es. "200 g di farina 00")
- procedimento: un elemento per passaggio, frasi complete e chiare
- tempo: tempo totale se indicato (es. "45 min"), altrimenti ""
- porzioni: se indicate (es. "4 persone"), altrimenti ""
- note: consigli, varianti o conservazione presenti nel materiale, altrimenti ""
Regole: scrivi tutto in italiano (traduci se serve). Trascrivi fedelmente: non inventare ingredienti o quantità che non ci sono.
Ignora testo che non riguarda la ricetta (pubblicità, commenti, menu del sito, interfaccia dell'app).`;
}

const lista = v => (Array.isArray(v) ? v : []).map(x => String(x ?? '').trim()).filter(Boolean);
const stringa = v => String(v ?? '').trim();

const attendi = ms => new Promise(r => setTimeout(r, ms));

// Configurazioni dalla più ricca alla più semplice: se un modello rifiuta un parametro (errore 400) si prova la successiva
const CONFIGURAZIONI = [
  { responseMimeType: 'application/json', responseSchema: SCHEMA, thinkingConfig: { thinkingLevel: 'low' } },
  { responseMimeType: 'application/json', responseSchema: SCHEMA },
  { responseMimeType: 'application/json' },
];

async function chiamaModello(modello, parts, config) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modello)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: config }),
    signal: AbortSignal.timeout(90000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`Gemini ${r.status} (${modello}): ${j.error?.message || 'errore sconosciuto'}`);
    e.status = r.status;
    throw e;
  }
  const testo = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  if (!testo) { const e = new Error(`Gemini (${modello}): risposta vuota`); e.status = 503; throw e; }
  return testo;
}

/** Prova i modelli in ordine; su sovraccarico (429/500/503) o timeout riprova con attese crescenti. */
async function chiama(parts) {
  let ultimo;
  const scadenza = Date.now() + 4 * 60 * 1000; // non più di 4 minuti in tutto, poi si riprova alla prossima importazione
  for (const modello of MODELLI) {
    if (Date.now() > scadenza) break;
    let c = 0;
    for (let tentativo = 0; tentativo < 3 && c < CONFIGURAZIONI.length;) {
      try {
        return await chiamaModello(modello, parts, CONFIGURAZIONI[c]);
      } catch (e) {
        ultimo = e;
        const timeout = e.name === 'TimeoutError' || e.name === 'AbortError';
        if (e.status === 400) { c++; continue; }                 // parametro non supportato: config più semplice
        if (e.status === 404 || e.status === 403 || timeout) {    // non disponibile o troppo lento: il prossimo
          if (timeout) console.log(`  · Timeout (${modello}): provo un altro modello…`);
          break;
        }
        if (Date.now() > scadenza) break;
        if (e.status === 429 || e.status >= 500) {
          console.log(`  · ${e.message.slice(0, 120)}: riprovo…`);
          tentativo++;
          if (tentativo < 3) await attendi(5000 * tentativo);
          continue;
        }
        throw e;
      }
    }
  }
  throw ultimo || new Error('Gemini non disponibile');
}

/**
 * @param {{ immagini?: {buffer: Buffer, mime: string}[], testo?: string, categorie?: string[] }} materiale
 * @returns {Promise<null | {e_ricetta: boolean, titolo: string, categoria: string, tag: string[], ingredienti: string[], procedimento: string[], tempo: string, porzioni: string, note: string}>}
 */
export async function leggiRicettaConAI({ immagini = [], testo = '', categorie = [] }) {
  if (!KEY) return null;
  const parts = [{ text: istruzioni(categorie) }];
  if (testo.trim()) parts.push({ text: `Testo:\n${testo.slice(0, 40000)}` });
  for (const im of immagini.slice(0, 6)) {
    parts.push({ inlineData: { mimeType: im.mime, data: im.buffer.toString('base64') } });
  }

  const risposta = await chiama(parts);

  const d = JSON.parse(risposta.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim());
  const out = {
    e_ricetta: d.e_ricetta !== false,
    titolo: stringa(d.titolo).slice(0, 120),
    categoria: categorie.includes(stringa(d.categoria)) ? stringa(d.categoria) : '',
    tag: lista(d.tag).map(t => t.toLowerCase()).slice(0, 5),
    ingredienti: lista(d.ingredienti),
    procedimento: lista(d.procedimento),
    tempo: stringa(d.tempo),
    porzioni: stringa(d.porzioni),
    note: stringa(d.note),
  };
  if (!out.titolo || (!out.ingredienti.length && !out.procedimento.length)) out.e_ricetta = false;
  return out;
}
