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
import { aiDisponibile, leggiRicettaConAI, leggiRicetteConAI } from './gemini.mjs';
import { cercaDoppione } from './doppioni.mjs';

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
// Ogni foto di Telegram ha un identificativo che resta uguale anche se viene inoltrata di nuovo
const fotoNote = new Set(db.ricette.flatMap(r => r.fotoTelegram || []));

function ricettaVuota(campi = {}) {
  return {
    id: nuovoId(), titolo: '', categoria: '', tag: [], fonte: '', immagine: '', tempo: '', porzioni: '',
    ingredienti: '', procedimento: '', note: '', stato: 'da-catalogare', ideale: false, baseId: null,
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

  if (!r.immagine && foto) {
    r.immagine = await salvaFoto(await scaricaFile(foto), r.id);
    r.fotoTelegram = [foto.file_unique_id].filter(Boolean);
  }
  return r;
}

/**
 * Ricette da uno o più screenshot (e/o testo): Gemini unisce le pagine della stessa ricetta
 * e separa i piatti diversi. Se Gemini non risponde, gli screenshot restano "in attesa".
 * Restituisce un array di ricette.
 */
async function daFotoOTesto({ foto = [], testo = '', quando }) {
  const immagini = [];
  for (const f of foto.slice(0, 10)) immagini.push({ ...(await scaricaFile(f)), id: f.file_unique_id });
  const idsFoto = immagini.map(im => im.id).filter(Boolean);

  let inAttesa = false;
  if (aiDisponibile && (immagini.length || testo.length > 150)) {
    try {
      const ricette = await leggiRicetteConAI({ immagini, testo, categorie: db.categorie });
      if (ricette?.length) {
        console.log(`  ✨ ${ricette.length === 1 ? 'Trascritta 1 ricetta' : `Trascritte ${ricette.length} ricette`}${immagini.length ? ` da ${immagini.length} immagin${immagini.length === 1 ? 'e' : 'i'}` : ''}`);
        return ricette.map((ai, n) => ricettaVuota({
          ...campiDaAI(ai),
          note: [AVVISO_AI, ai.note].filter(Boolean).join('\n\n'),
          origine: immagini.length ? 'telegram-screenshot' : 'telegram',
          creata: quando,
          // le foto usate per questa ricetta (se Gemini non lo dice: tutte alla prima)
          fotoTelegram: ai.immagini.length ? ai.immagini.map(i => immagini[i]?.id).filter(Boolean) : (n === 0 ? idsFoto : []),
        }));
      }
      console.log('  · L\'AI non ha trovato una ricetta: salvo il messaggio così com\'è');
    } catch (e) {
      console.log(`  ⚠ Trascrizione non riuscita (${e.message})`);
      inAttesa = immagini.length > 0; // Gemini sovraccarico o irraggiungibile: riproverò alle prossime importazioni
    }
  }

  const r = ricettaVuota({
    titolo: primaRiga(testo) || (inAttesa ? 'Screenshot in attesa di trascrizione' : immagini.length ? 'Ricetta da Telegram (foto)' : 'Ricetta da Telegram'),
    note: [inAttesa && AVVISO_ATTESA, testo.trim()].filter(Boolean).join('\n\n'),
    origine: immagini.length ? 'telegram-screenshot' : 'telegram',
    creata: quando,
    fotoTelegram: idsFoto,
  });
  if (immagini.length) {
    const percorsi = [];
    for (const [i, im] of (inAttesa ? immagini : immagini.slice(0, 1)).entries()) percorsi.push(await salvaFoto(im, r.id, i));
    r.immagine = percorsi[0];
    if (inAttesa) {
      r.trascrizione = { immagini: percorsi, testo, tentativi: 1 };
      console.log('  ⏳ Salvato in attesa: riproverò a trascriverlo alla prossima importazione');
    }
  }
  return [r];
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
      const ricette = await leggiRicetteConAI({ immagini, testo: t.testo || '', categorie: db.categorie });
      if (ricette?.length) {
        const [prima, ...altre] = ricette;
        // tolgo la foto solo se era lo screenshot stesso (non una copertina scelta a mano nel frattempo)
        Object.assign(r, campiDaAI(prima), {
          immagine: t.immagini.includes(r.immagine) ? '' : r.immagine,
          note: [AVVISO_AI, prima.note].filter(Boolean).join('\n\n'),
        });
        delete r.trascrizione;
        for (const ai of altre) {
          db.ricette.push(ricettaVuota({ ...campiDaAI(ai), note: [AVVISO_AI, ai.note].filter(Boolean).join('\n\n'), origine: 'telegram-screenshot', creata: r.creata }));
        }
        for (const p of t.immagini) await unlink(p).catch(() => {});
        console.log(`  ✨ Trascritta ora: ${ricette.map(x => x.titolo).join(', ')}`);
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

/** Segna come "possibile doppione" le ricette nuove molto simili a una già presente (o a un'altra appena arrivata). */
function segnaDoppioni(nuove) {
  const confronto = [...db.ricette];
  for (const r of nuove) {
    if (!r.ingredienti && !r.titolo) continue;
    const trovato = cercaDoppione(r, confronto);
    if (trovato) {
      r.doppioneDi = trovato.ricetta.id;
      console.log(`  ⚑ "${r.titolo}" sembra uguale a "${trovato.ricetta.titolo}" (${Math.round(trovato.punteggio * 100)}%): la segnalo nell'app`);
    }
    confronto.push(r);
  }
}

/* ---------------- Telegram: raggruppo i messaggi ---------------- */

const FINESTRA_RAFFICA = 5 * 60;  // screenshot dello stesso mittente a meno di 5 minuti l'uno dall'altro = stessa raffica
const FINESTRA_DIDASCALIA = 3 * 60;
const ATTESA_RAFFICA = 2 * 60;    // se l'ultimo screenshot è di meno di 2 minuti fa, forse ne stanno arrivando altri

// Messaggio "separè": chiude la ricetta in corso (gli screenshot prima vanno insieme, quelli dopo sono un'altra ricetta)
const SEPARATORI = new Set(['fine', 'finito', 'finita', 'stop', 'basta', '---', '--', '—', '✅', '✔', '✔️', '🔚', '/fine']);
const eSeparatore = t => SEPARATORI.has(String(t || '').trim().toLowerCase().replace(/@\w+$/, '').replace(/[.!]+$/, ''));

function raggruppa(aggiornamenti) {
  const unita = [];
  for (const u of aggiornamenti) {
    const m = u.message || u.channel_post;
    if (!m) continue;
    if (CHAT && String(m.chat.id) !== CHAT) continue;
    const testo = m.text || m.caption || '';
    const foto = m.photo?.length ? fotoMigliore(m.photo)
      : m.document?.mime_type?.startsWith('image/') ? m.document : null; // anche immagini inviate "come file"
    if (!foto && eSeparatore(testo)) {
      const ultima = unita.at(-1);
      if (ultima) ultima.chiusa = true;
      continue;
    }
    if (testo.startsWith('/')) continue; // altri comandi al bot
    const conLink = estraiLink(m).link.length > 0;
    const mittente = `${m.chat.id}:${m.from?.id ?? m.sender_chat?.id ?? ''}`;
    const prec = unita.at(-1);
    const vicino = (sec) => prec && !prec.chiusa && prec.mittente === mittente && !prec.conLink && !conLink && m.date - prec.ultimo <= sec;

    let x = null;
    if (m.media_group_id && prec?.album === m.media_group_id) x = prec;                       // stesso album
    else if (foto && vicino(FINESTRA_RAFFICA) && prec.foto.length && prec.foto.length < 10) x = prec;  // altro screenshot della raffica
    else if (foto && vicino(FINESTRA_DIDASCALIA) && !prec.foto.length && prec.testo.length <= 200) x = prec; // titolo scritto prima degli screenshot
    else if (!foto && testo && vicino(FINESTRA_DIDASCALIA) && prec.foto.length && testo.length <= 200) x = prec; // titolo scritto dopo

    if (!x) {
      x = { messaggi: [], testo: '', foto: [], quando: new Date(m.date * 1000).toISOString(), mittente, conLink, album: m.media_group_id, primoUpdate: u.update_id, ultimo: m.date };
      unita.push(x);
    }
    x.messaggi.push(m);
    x.ultimo = m.date;
    x.album ||= m.media_group_id;
    if (foto) x.foto.push(foto);
    if (testo) x.testo = [x.testo, testo].filter(Boolean).join('\n\n');
  }
  return unita;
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
  // Il comando /fine compare nel menu del bot nel gruppo (basta toccare "/")
  await tg('setMyCommands', { commands: [{ command: 'fine', description: 'Chiude la ricetta: gli screenshot mandati prima vanno insieme' }] }).catch(() => {});
  console.log(`Bot collegato: @${io.username} (legge i messaggi dei gruppi: ${io.can_read_all_group_messages ? 'sì' : 'NO, disattiva la privacy con /setprivacy'})`);
  console.log(`Trascrizione con AI: ${aiDisponibile ? 'attiva' : 'non configurata (manca GEMINI_API_KEY)'}`);

  stato = await leggiJson(FILE_STATO, { offset: 0 });
  const leggiAggiornamenti = () => tg('getUpdates', {
    offset: stato.offset || 0,
    timeout: 0,
    allowed_updates: ['message', 'channel_post'],
  });
  let aggiornamenti = await leggiAggiornamenti();

  // Se gli ultimi screenshot sono appena arrivati, aspetto un po': forse ne stanno arrivando altri della stessa ricetta
  for (let attese = 0; attese < 2 && aggiornamenti.length; attese++) {
    const ultima = raggruppa(aggiornamenti).at(-1);
    const eta = Math.floor(Date.now() / 1000) - (ultima?.ultimo ?? 0);
    if (!ultima?.foto.length || ultima.chiusa || eta >= ATTESA_RAFFICA) break; // chiusa con "fine": niente da aspettare
    const sec = ATTESA_RAFFICA - eta + 5;
    console.log(`  … Gli ultimi screenshot sono di ${eta} secondi fa: aspetto ${sec} secondi nel caso ne arrivino altri`);
    await new Promise(r => setTimeout(r, sec * 1000));
    aggiornamenti = await leggiAggiornamenti();
  }

  if (!aggiornamenti.length) {
    console.log('Nessun messaggio nuovo. Il bot vede solo i messaggi arrivati dopo il suo ingresso nel gruppo.');
    modificate = await riprovaTrascrizioni();
    if (modificate) await writeFile(FILE_DATI, JSON.stringify(db, null, 2) + '\n');
    process.exit(0);
  }

  const chat = new Map();
  for (const u of aggiornamenti) { const c = (u.message || u.channel_post)?.chat; if (c) chat.set(c.id, c.title || c.first_name || c.type); }
  console.log(`Messaggi ricevuti: ${aggiornamenti.length}, da: ${[...chat].map(([id, t]) => `${t} (id ${id})`).join(', ')}`);

  // Raggruppo i messaggi: album, raffiche di screenshot e titolo scritto a parte = una sola unità
  const unita = raggruppa(aggiornamenti);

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
        // scarto le foto già importate in passato (stesso file inoltrato di nuovo)
        const fotoNuove = x.foto.filter(f => !f.file_unique_id || !fotoNote.has(f.file_unique_id));
        if (x.foto.length && !fotoNuove.length) {
          console.log(`  = ${x.foto.length === 1 ? 'Questo screenshot è già' : 'Questi screenshot sono già'} nel ricettario`);
          continue;
        }
        fotoNuove.forEach(f => f.file_unique_id && fotoNote.add(f.file_unique_id));
        aggiunte.push(...await daFotoOTesto({ ...x, foto: fotoNuove }));
      }
    } catch (e) {
      console.log(`  ⚠ Messaggio ${x.messaggi[0].message_id} saltato: ${e.message}`);
    }
  }

  stato.offset = aggiornamenti.at(-1).update_id + 1;
  modificate = await riprovaTrascrizioni();
}

segnaDoppioni(aggiunte);
db.ricette.push(...aggiunte);
if (aggiunte.length || modificate) await writeFile(FILE_DATI, JSON.stringify(db, null, 2) + '\n');
if (stato) await writeFile(FILE_STATO, JSON.stringify(stato, null, 2) + '\n');

console.log(`Importate ${aggiunte.length} ricette.`);
for (const r of aggiunte) console.log(`  + ${r.titolo}${r.categoria ? ` (${r.categoria})` : ''}`);
