// Aggiunge ricette a data/ricette.json. Viene eseguito dalla GitHub Action .github/workflows/telegram.yml.
//
// Due modalità:
//  - LINK_DA_IMPORTARE impostato  → importa solo quel link (pulsante + dell'app)
//  - altrimenti                   → legge i nuovi messaggi del gruppo Telegram
//
// Variabili d'ambiente:
//   TELEGRAM_BOT_TOKEN  token del bot creato con @BotFather
//   TELEGRAM_CHAT_ID    (facoltativa) legge solo i messaggi di quella chat
//   GEMINI_API_KEY      (facoltativa) trascrive screenshot e pagine senza dati strutturati
//   LINK_DA_IMPORTARE   (facoltativa) link da importare
//   ID_RICHIESTA        (facoltativa) id da dare alla ricetta importata dal link

import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { estraiRicetta, indovinaCategoria, titoloDaUrl, normalizzaUrl } from './estrai-ricetta.mjs';
import { aiDisponibile, leggiRicettaConAI } from './gemini.mjs';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim();
const CHAT = process.env.TELEGRAM_CHAT_ID?.trim();
const LINK = process.env.LINK_DA_IMPORTARE?.trim();
const ID_RICHIESTA = /^[a-z0-9]{6,24}$/.test(process.env.ID_RICHIESTA || '') ? process.env.ID_RICHIESTA : '';
const FILE_DATI = 'data/ricette.json';
const FILE_STATO = 'data/telegram-stato.json';
const CARTELLA_FOTO = 'data/immagini';
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const AVVISO_AI = '✨ Trascritta in automatico: controlla che quantità e passaggi siano giusti.';
const AVVISO_ATTESA = '⏳ Trascrizione in attesa: il servizio era occupato, riprovo da sola alla prossima importazione.';
const MAX_TENTATIVI = 6;

/* ---------------- Utilità ---------------- */

async function tg(metodo, parametri = {}) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${metodo}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(parametri),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`Telegram ${metodo}: ${j.description}`);
  return j.result;
}

async function leggiJson(percorso, predefinito) {
  try { return JSON.parse(await readFile(percorso, 'utf8')); } catch { return predefinito; }
}

const nuovoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const primaRiga = t => (String(t || '').split('\n').map(s => s.trim()).find(Boolean) || '').slice(0, 120);

function estraiLink(m) {
  const testo = m.text || m.caption || '';
  const trovati = [];
  for (const e of [...(m.entities || []), ...(m.caption_entities || [])]) {
    if (e.type === 'url') trovati.push(testo.substr(e.offset, e.length));
    if (e.type === 'text_link') trovati.push(e.url);
  }
  if (m.link_preview_options?.url) trovati.push(m.link_preview_options.url);
  for (const x of testo.match(/https?:\/\/[^\s<>"]+/gi) || []) trovati.push(x.replace(/[).,;:!?]+$/, ''));
  const norm = trovati.map(u => (/^https?:\/\//i.test(u) ? u : `https://${u}`)).map(normalizzaUrl).filter(Boolean);
  return { link: [...new Set(norm)], grezzi: trovati };
}

async function leggiPagina(url) {
  const r = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: { 'user-agent': UA, 'accept-language': 'it-IT,it;q=0.9,en;q=0.5', accept: 'text/html,*/*' },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const html = (await r.text()).slice(0, 3_000_000);
  return estraiRicetta(html, r.url || url);
}

function fotoMigliore(dimensioni) {
  const adatte = dimensioni.filter(f => Math.max(f.width, f.height) <= 1600);
  return adatte.length ? adatte.at(-1) : dimensioni[0];
}

async function scaricaFile(file) {
  const info = await tg('getFile', { file_id: file.file_id });
  const r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${info.file_path}`);
  if (!r.ok) throw new Error(`Download foto: HTTP ${r.status}`);
  const ext = (info.file_path.match(/\.(jpe?g|png|webp)$/i)?.[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
  const mime = file.mime_type || { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext];
  return { buffer: Buffer.from(await r.arrayBuffer()), ext, mime };
}

async function salvaFoto({ buffer, ext }, id, n = 0) {
  await mkdir(CARTELLA_FOTO, { recursive: true });
  const percorso = `${CARTELLA_FOTO}/${id}${n ? `-${n}` : ''}.${ext}`;
  await writeFile(percorso, buffer);
  return percorso;
}

/* ---------------- Dati ---------------- */

const db = await leggiJson(FILE_DATI, { versione: 1, categorie: [], ricette: [] });
const linkNoti = new Set(db.ricette.map(r => normalizzaUrl(r.fonte)).filter(Boolean));

function ricettaVuota(campi = {}) {
  return {
    id: nuovoId(), titolo: '', categoria: '', tag: [], fonte: '', immagine: '', tempo: '', porzioni: '',
    ingredienti: '', procedimento: '', note: '', stato: 'da-catalogare', voto: 0, ideale: false, baseId: null,
    creata: new Date().toISOString(), ...campi,
  };
}

function campiDaAI(ai) {
  return {
    titolo: ai.titolo,
    categoria: ai.categoria,
    tag: ai.tag,
    ingredienti: ai.ingredienti.join('\n'),
    procedimento: ai.procedimento.join('\n'),
    tempo: ai.tempo,
    porzioni: ai.porzioni,
  };
}

/** Ricetta da un link: dati strutturati del sito, oppure l'AI sul testo della pagina. */
async function daLink(url, { nota = '', foto = null, origine, quando, id } = {}) {
  let dati = {};
  try { dati = await leggiPagina(url); } catch (e) { console.log(`  ⚠ Non riesco a leggere ${url}: ${e.message}`); }

  const r = ricettaVuota({
    ...(id ? { id } : {}),
    titolo: dati.titolo || primaRiga(nota) || titoloDaUrl(url),
    categoria: indovinaCategoria(dati.categoriaSito, db.categorie),
    fonte: url,
    immagine: dati.immagine || '',
    tempo: dati.tempo || '',
    porzioni: dati.porzioni || '',
    ingredienti: dati.ingredienti || '',
    procedimento: dati.procedimento || '',
    note: nota,
    origine,
    ...(quando ? { creata: quando } : {}),
  });

  if (!r.ingredienti && aiDisponibile) {
    const testo = [
      dati.titolo && `Titolo della pagina: ${dati.titolo}`,
      nota && `Messaggio di chi l'ha salvata: ${nota}`,
      dati.testoPagina && `Contenuto della pagina:\n${dati.testoPagina}`,
    ].filter(Boolean).join('\n\n');
    if (testo.length > 80) {
      try {
        const ai = await leggiRicettaConAI({ testo, categorie: db.categorie });
        if (ai?.e_ricetta) {
          Object.assign(r, campiDaAI(ai), {
            categoria: ai.categoria || r.categoria,
            tempo: r.tempo || ai.tempo,
            porzioni: r.porzioni || ai.porzioni,
            note: [AVVISO_AI, ai.note, nota].filter(Boolean).join('\n\n'),
          });
          console.log('  ✨ Ricetta letta dal testo della pagina con l\'AI');
        }
      } catch (e) { console.log(`  ⚠ AI non disponibile: ${e.message}`); }
    }
  }

  if (!r.immagine && foto) r.immagine = await salvaFoto(await scaricaFile(foto), r.id);
  return r;
}

/** Ricetta da screenshot e/o testo: trascritta dall'AI; se non si può, salvo foto e testo così come sono. */
async function daFotoOTesto({ foto = [], testo = '', quando }) {
  const immagini = [];
  for (const f of foto.slice(0, 6)) immagini.push(await scaricaFile(f));

  let inAttesa = false;
  if (aiDisponibile && (immagini.length || testo.length > 150)) {
    try {
      const ai = await leggiRicettaConAI({ immagini, testo, categorie: db.categorie });
      if (ai?.e_ricetta) {
        console.log(`  ✨ Trascritta con l'AI${immagini.length ? ` da ${immagini.length} immagin${immagini.length === 1 ? 'e' : 'i'}` : ''}`);
        return ricettaVuota({
          ...campiDaAI(ai),
          note: [AVVISO_AI, ai.note].filter(Boolean).join('\n\n'),
          origine: immagini.length ? 'telegram-screenshot' : 'telegram',
          creata: quando,
        });
      }
      console.log('  · L\'AI non ha trovato una ricetta: salvo il messaggio così com\'è');
    } catch (e) {
      console.log(`  ⚠ Trascrizione non riuscita (${e.message})`);
      inAttesa = immagini.length > 0; // Gemini sovraccarico o irraggiungibile: riproverò alle prossime importazioni
    }
  }

  if (inAttesa) {
    const r = ricettaVuota({
      titolo: primaRiga(testo) || 'Screenshot in attesa di trascrizione',
      note: [AVVISO_ATTESA, testo.trim()].filter(Boolean).join('\n\n'),
      origine: 'telegram-screenshot',
      creata: quando,
    });
    const percorsi = [];
    for (const [i, im] of immagini.entries()) percorsi.push(await salvaFoto(im, r.id, i));
    r.immagine = percorsi[0];
    r.trascrizione = { immagini: percorsi, testo, tentativi: 1 };
    console.log('  ⏳ Salvato in attesa: riproverò a trascriverlo alla prossima importazione');
    return r;
  }

  const r = ricettaVuota({
    titolo: primaRiga(testo) || (immagini.length ? 'Ricetta da Telegram (foto)' : 'Ricetta da Telegram'),
    note: testo.trim(),
    origine: 'telegram',
    creata: quando,
  });
  if (immagini.length) r.immagine = await salvaFoto(immagini[0], r.id);
  return r;
}

/** Riprova a trascrivere gli screenshot rimasti in attesa. Restituisce quante ricette ha cambiato. */
async function riprovaTrascrizioni() {
  if (!aiDisponibile) return 0;
  let cambiate = 0;
  const inAttesa = db.ricette.filter(r => r.trascrizione?.immagini?.length).slice(0, 3);
  for (const r of inAttesa) {
    const t = r.trascrizione;
    try {
      const immagini = [];
      for (const p of t.immagini) {
        const ext = p.split('.').pop();
        immagini.push({ buffer: await readFile(p), mime: { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext] || 'image/jpeg' });
      }
      const ai = await leggiRicettaConAI({ immagini, testo: t.testo || '', categorie: db.categorie });
      if (ai?.e_ricetta) {
        // tolgo la foto solo se era lo screenshot stesso (non una copertina scelta a mano nel frattempo)
        Object.assign(r, campiDaAI(ai), {
          immagine: t.immagini.includes(r.immagine) ? '' : r.immagine,
          note: [AVVISO_AI, ai.note].filter(Boolean).join('\n\n'),
        });
        delete r.trascrizione;
        for (const p of t.immagini) await unlink(p).catch(() => {});
        console.log(`  ✨ Trascritta ora: ${r.titolo}`);
      } else {
        delete r.trascrizione;
        r.note = String(r.note || '').replace(AVVISO_ATTESA, '').trim();
        console.log(`  · Nello screenshot "${r.titolo}" l'AI non ha trovato una ricetta: resta la foto`);
      }
      cambiate++;
    } catch (e) {
      t.tentativi = (t.tentativi || 1) + 1;
      if (t.tentativi >= MAX_TENTATIVI) {
        delete r.trascrizione;
        r.note = String(r.note || '').replace(AVVISO_ATTESA, 'Trascrizione automatica non riuscita: la ricetta resta come foto.').trim();
      }
      console.log(`  ⚠ Ancora niente per "${r.titolo}" (tentativo ${t.tentativi}): ${e.message.slice(0, 120)}`);
      cambiate++;
    }
  }
  return cambiate;
}

/* ---------------- Esecuzione ---------------- */

const aggiunte = [];
let stato = null;
let modificate = 0;

if (LINK) {
  // ----- Modalità link (dal pulsante + dell'app) -----
  const url = normalizzaUrl(/^https?:\/\//i.test(LINK) ? LINK : `https://${LINK}`);
  if (!url) {
    console.log(`Link non valido: ${LINK}`);
  } else if (linkNoti.has(url)) {
    console.log(`Questa ricetta è già nel ricettario: ${url}`);
  } else {
    console.log(`Importo il link ${url}`);
    aggiunte.push(await daLink(url, { origine: 'link', id: ID_RICHIESTA }));
  }
} else {
  // ----- Modalità Telegram -----
  if (!TOKEN) {
    console.log('Manca il secret TELEGRAM_BOT_TOKEN: niente da importare.');
    process.exit(0);
  }
  const io = await tg('getMe');
  console.log(`Bot collegato: @${io.username} (legge i messaggi dei gruppi: ${io.can_read_all_group_messages ? 'sì' : 'NO, disattiva la privacy con /setprivacy'})`);
  console.log(`Trascrizione con AI: ${aiDisponibile ? 'attiva' : 'non configurata (manca GEMINI_API_KEY)'}`);

  stato = await leggiJson(FILE_STATO, { offset: 0 });
  const aggiornamenti = await tg('getUpdates', {
    offset: stato.offset || 0,
    timeout: 0,
    allowed_updates: ['message', 'channel_post'],
  });

  if (!aggiornamenti.length) {
    console.log('Nessun messaggio nuovo. Il bot vede solo i messaggi arrivati dopo il suo ingresso nel gruppo.');
    modificate = await riprovaTrascrizioni();
    if (modificate) await writeFile(FILE_DATI, JSON.stringify(db, null, 2) + '\n');
    process.exit(0);
  }

  const chat = new Map();
  for (const u of aggiornamenti) { const c = (u.message || u.channel_post)?.chat; if (c) chat.set(c.id, c.title || c.first_name || c.type); }
  console.log(`Messaggi ricevuti: ${aggiornamenti.length}, da: ${[...chat].map(([id, t]) => `${t} (id ${id})`).join(', ')}`);

  // Raggruppo i messaggi: un album di foto (anche con didascalia) = una sola ricetta
  const unita = [];
  const album = new Map();
  for (const u of aggiornamenti) {
    const m = u.message || u.channel_post;
    if (!m) continue;
    if (CHAT && String(m.chat.id) !== CHAT) continue;
    const testo = m.text || m.caption || '';
    if (testo.startsWith('/')) continue; // comandi al bot
    const foto = m.photo?.length ? fotoMigliore(m.photo)
      : m.document?.mime_type?.startsWith('image/') ? m.document : null; // anche immagini inviate "come file"
    const quando = new Date(m.date * 1000).toISOString();

    let x = m.media_group_id && album.get(m.media_group_id);
    if (!x) {
      x = { messaggi: [], testo: '', foto: [], quando };
      unita.push(x);
      if (m.media_group_id) album.set(m.media_group_id, x);
    }
    x.messaggi.push(m);
    if (foto) x.foto.push(foto);
    if (testo) x.testo = [x.testo, testo].filter(Boolean).join('\n\n');
  }

  for (const x of unita) {
    try {
      const tutti = new Set();
      const grezzi = [];
      for (const m of x.messaggi) {
        const e = estraiLink(m);
        e.link.forEach(l => tutti.add(l));
        grezzi.push(...e.grezzi);
      }
      const nuovi = [...tutti].filter(l => !linkNoti.has(l));

      if (tutti.size && !nuovi.length) {
        console.log(`  = Già presente: ${[...tutti].join(', ')}`);
      } else if (nuovi.length) {
        let nota = x.testo;
        for (const g of grezzi.sort((a, b) => b.length - a.length)) nota = nota.split(g).join('');
        nota = nota.replace(/https?:\/\/\S+/g, '').replace(/[ \t]+/g, ' ').trim();
        for (const l of nuovi) {
          aggiunte.push(await daLink(l, { nota, foto: x.foto[0], origine: 'telegram', quando: x.quando }));
          linkNoti.add(l);
        }
      } else if (x.foto.length || x.testo.trim()) {
        aggiunte.push(await daFotoOTesto(x));
      }
    } catch (e) {
      console.log(`  ⚠ Messaggio ${x.messaggi[0].message_id} saltato: ${e.message}`);
    }
  }

  stato.offset = aggiornamenti.at(-1).update_id + 1;
  modificate = await riprovaTrascrizioni();
}

db.ricette.push(...aggiunte);
if (aggiunte.length || modificate) await writeFile(FILE_DATI, JSON.stringify(db, null, 2) + '\n');
if (stato) await writeFile(FILE_STATO, JSON.stringify(stato, null, 2) + '\n');

console.log(`Importate ${aggiunte.length} ricette.`);
for (const r of aggiunte) console.log(`  + ${r.titolo}${r.categoria ? ` (${r.categoria})` : ''}`);
