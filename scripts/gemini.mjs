// Trascrive una ricetta da screenshot o da testo usando l'API di Google Gemini.
// Serve il secret GEMINI_API_KEY (chiave gratuita da https://aistudio.google.com/apikey).
// Facoltativo: la variabile GEMINI_MODEL per scegliere un modello diverso.

const KEY = process.env.GEMINI_API_KEY?.trim();
// Se un modello è sovraccarico o non disponibile si passa al successivo
const MODELLI = [...new Set([process.env.GEMINI_MODEL?.trim(), 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash'].filter(Boolean))];

export const aiDisponibile = !!KEY;

const RICETTA = {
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
    immagini: { type: 'ARRAY', items: { type: 'INTEGER' } },
  },
  required: ['e_ricetta', 'titolo', 'ingredienti', 'procedimento'],
};
const SCHEMA = { type: 'OBJECT', properties: { ricette: { type: 'ARRAY', items: RICETTA } }, required: ['ricette'] };

function istruzioni(categorie, nImmagini) {
  return `Sei un assistente che trascrive ricette di cucina per un ricettario di famiglia.
Dal materiale che segue (screenshot e/o testo) estrai le ricette e rispondi SOLO con un oggetto JSON {"ricette": [...]}.
${nImmagini > 1 ? `Ci sono ${nImmagini} immagini numerate da 1 a ${nImmagini}, nell'ordine in cui sono state inviate. Di solito sono più pagine o parti della STESSA ricetta (per esempio ingredienti in una e procedimento in un'altra, o un testo lungo spezzato): in quel caso uniscile in un'unica ricetta, senza ripetere gli ingredienti. Crea ricette separate solo se le immagini mostrano chiaramente piatti diversi.
` : ''}Ogni ricetta ha questi campi:
- e_ricetta: true se è davvero una ricetta, altrimenti false
- titolo: nome del piatto, breve e chiaro (es. "Torta di mele della nonna")
- categoria: esattamente una tra ${JSON.stringify(categorie)}, oppure "" se nessuna è adatta
- tag: da 0 a 5 etichette brevi in minuscolo (tipo di piatto come "risotto" o "torta", ingrediente principale, caratteristiche come "veloce", "senza forno")
- ingredienti: un elemento per ingrediente, con la quantità davanti se presente (es. "200 g di farina 00")
- procedimento: un elemento per passaggio, frasi complete e chiare
- tempo: tempo totale se indicato (es. "45 min"), altrimenti ""
- porzioni: se indicate (es. "4 persone"), altrimenti ""
- note: consigli, varianti o conservazione presenti nel materiale, altrimenti ""
- immagini: i numeri delle immagini usate per questa ricetta (lista vuota se non ci sono immagini)
Regole: scrivi tutto in italiano (traduci se serve). Trascrivi fedelmente: non inventare ingredienti o quantità che non ci sono.
Ignora testo che non riguarda la ricetta (pubblicità, commenti, menu del sito, interfaccia dell'app).
Se non c'è nessuna ricetta rispondi {"ricette": []}.`;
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

function normalizzaRicetta(d, categorie, nImmagini) {
  const out = {
    e_ricetta: d?.e_ricetta !== false,
    titolo: stringa(d?.titolo).slice(0, 120),
    categoria: categorie.includes(stringa(d?.categoria)) ? stringa(d?.categoria) : '',
    tag: lista(d?.tag).map(t => t.toLowerCase()).slice(0, 5),
    ingredienti: lista(d?.ingredienti),
    procedimento: lista(d?.procedimento),
    tempo: stringa(d?.tempo),
    porzioni: stringa(d?.porzioni),
    note: stringa(d?.note),
    immagini: [...new Set((Array.isArray(d?.immagini) ? d.immagini : []).map(Number).filter(n => n >= 1 && n <= nImmagini))].map(n => n - 1),
  };
  if (!out.titolo || (!out.ingredienti.length && !out.procedimento.length)) out.e_ricetta = false;
  return out;
}

/**
 * Legge una o più ricette da screenshot e/o testo.
 * Più screenshot della stessa ricetta diventano una sola ricetta; screenshot di piatti diversi, ricette separate.
 * @returns {Promise<null | Array<{titolo, categoria, tag, ingredienti, procedimento, tempo, porzioni, note, immagini: number[]}>>}
 *          null se l'AI non è configurata; le immagini sono indici (da 0) dell'array passato.
 */
export async function leggiRicetteConAI({ immagini = [], testo = '', categorie = [] }) {
  if (!KEY) return null;
  const usate = immagini.slice(0, 10);
  const parts = [{ text: istruzioni(categorie, usate.length) }];
  if (testo.trim()) parts.push({ text: `Testo:\n${testo.slice(0, 40000)}` });
  usate.forEach((im, i) => {
    if (usate.length > 1) parts.push({ text: `Immagine ${i + 1}:` });
    parts.push({ inlineData: { mimeType: im.mime, data: im.buffer.toString('base64') } });
  });

  const risposta = await chiama(parts);
  const d = JSON.parse(risposta.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim());
  // tollero anche una risposta con una ricetta sola, senza la lista "ricette"
  const grezze = Array.isArray(d?.ricette) ? d.ricette : Array.isArray(d) ? d : d?.titolo ? [d] : [];
  return grezze.map(x => normalizzaRicetta(x, categorie, usate.length)).filter(x => x.e_ricetta);
}

/** Comodità per testo o singola pagina: la prima ricetta trovata, oppure null. */
export async function leggiRicettaConAI(materiale) {
  const ricette = await leggiRicetteConAI(materiale);
  if (ricette === null) return null;
  return ricette[0] ? { ...ricette[0], e_ricetta: true } : { e_ricetta: false, ingredienti: [], procedimento: [] };
}
