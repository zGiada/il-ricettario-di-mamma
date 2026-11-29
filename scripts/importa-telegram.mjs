// Legge i nuovi messaggi del gruppo Telegram e li aggiunge a data/ricette.json come "Da catalogare".
// Viene eseguito dalla GitHub Action .github/workflows/telegram.yml.
//
// Variabili d'ambiente:
//   TELEGRAM_BOT_TOKEN  (obbligatoria) token del bot creato con @BotFather
//   TELEGRAM_CHAT_ID    (facoltativa)  se impostata, legge solo i messaggi di quella chat

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { estraiRicetta, indovinaCategoria, titoloDaUrl, normalizzaUrl } from './estrai-ricetta.mjs';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim();
const CHAT = process.env.TELEGRAM_CHAT_ID?.trim();
const FILE_DATI = 'data/ricette.json';
const FILE_STATO = 'data/telegram-stato.json';
const CARTELLA_FOTO = 'data/immagini';
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

if (!TOKEN) {
  console.log('Manca il secret TELEGRAM_BOT_TOKEN: niente da importare.');
  process.exit(0);
}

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

function estraiLink(m, testo) {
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
  const adatte = dimensioni.filter(f => Math.max(f.width, f.height) <= 1280);
  return adatte.length ? adatte.at(-1) : dimensioni[0];
}

async function scaricaFoto(foto, id) {
  const file = await tg('getFile', { file_id: foto.file_id });
  const r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${file.file_path}`);
  if (!r.ok) throw new Error(`Foto: HTTP ${r.status}`);
  await mkdir(CARTELLA_FOTO, { recursive: true });
  const ext = (file.file_path.match(/\.(jpe?g|png|webp)$/i)?.[1] || 'jpg').toLowerCase();
  const percorso = `${CARTELLA_FOTO}/${id}.${ext}`;
  await writeFile(percorso, Buffer.from(await r.arrayBuffer()));
  return percorso;
}

const primaRiga = t => (t.split('\n').map(s => s.trim()).find(Boolean) || '').slice(0, 120);

/* ---------------- Esecuzione ---------------- */

const db = await leggiJson(FILE_DATI, { versione: 1, categorie: [], ricette: [] });
const stato = await leggiJson(FILE_STATO, { offset: 0 });

const io = await tg('getMe');
console.log(`Bot collegato: @${io.username} (legge i messaggi dei gruppi: ${io.can_read_all_group_messages ? 'sì' : 'NO, disattiva la privacy con /setprivacy'})`);

const aggiornamenti = await tg('getUpdates', {
  offset: stato.offset || 0,
  timeout: 0,
  allowed_updates: ['message', 'channel_post'],
});

if (!aggiornamenti.length) {
  console.log('Nessun messaggio nuovo. Il bot vede solo i messaggi arrivati dopo il suo ingresso nel gruppo.');
  process.exit(0);
}

const chat = new Map();
for (const u of aggiornamenti) { const c = (u.message || u.channel_post)?.chat; if (c) chat.set(c.id, c.title || c.first_name || c.type); }
console.log(`Messaggi ricevuti: ${aggiornamenti.length}, da: ${[...chat].map(([id, t]) => `${t} (id ${id})`).join(', ')}`);

const linkNoti = new Set(db.ricette.map(r => normalizzaUrl(r.fonte)).filter(Boolean));
const album = new Map(); // media_group_id → ricetta (un album di foto = una sola ricetta)
const aggiunte = [];

for (const u of aggiornamenti) {
  const m = u.message || u.channel_post;
  if (!m) continue;
  if (CHAT && String(m.chat.id) !== CHAT) continue;

  const testo = m.text || m.caption || '';
  if (testo.startsWith('/')) continue; // comandi al bot

  const quando = new Date(m.date * 1000).toISOString();
  // Foto normale, oppure immagine inviata "come file" (senza compressione)
  const foto = m.photo?.length ? fotoMigliore(m.photo)
    : m.document?.mime_type?.startsWith('image/') ? m.document : null;

  // Foto successive di un album già importato: aggiungo solo l'eventuale didascalia
  const gia = m.media_group_id && album.get(m.media_group_id);
  if (gia) {
    if (testo && !gia.note.includes(testo)) gia.note = [gia.note, testo].filter(Boolean).join('\n\n');
    if (testo && gia.titolo === 'Ricetta da Telegram (foto)') gia.titolo = primaRiga(testo);
    continue;
  }

  try {
    const { link: tuttiLink, grezzi } = estraiLink(m, testo);
    const link = tuttiLink.filter(l => !linkNoti.has(l));
    const nuove = [];

    if (tuttiLink.length && !link.length) {
      console.log(`  = Già presente: ${tuttiLink.join(', ')}`);
    } else if (link.length) {
      let nota = testo;
      for (const g of grezzi.sort((a, b) => b.length - a.length)) nota = nota.split(g).join('');
      nota = nota.replace(/https?:\/\/\S+/g, '').replace(/[ \t]+/g, ' ').trim();

      for (const l of link) {
        let dati = {};
        try { dati = await leggiPagina(l); } catch (e) { console.log(`  ⚠ Non riesco a leggere ${l}: ${e.message}`); }
        const id = nuovoId();
        nuove.push({
          id,
          titolo: dati.titolo || primaRiga(nota) || titoloDaUrl(l),
          categoria: indovinaCategoria(dati.categoriaSito, db.categorie),
          tag: [],
          fonte: l,
          immagine: dati.immagine || (foto ? await scaricaFoto(foto, id) : ''),
          tempo: dati.tempo || '',
          porzioni: dati.porzioni || '',
          ingredienti: dati.ingredienti || '',
          procedimento: dati.procedimento || '',
          note: nota,
          stato: 'da-catalogare',
          voto: 0,
          ideale: false,
          baseId: null,
          origine: 'telegram',
          creata: quando,
        });
        linkNoti.add(l);
      }
    } else if (foto || testo.trim()) {
      const id = nuovoId();
      nuove.push({
        id,
        titolo: primaRiga(testo) || 'Ricetta da Telegram (foto)',
        categoria: '', tag: [], fonte: '',
        immagine: foto ? await scaricaFoto(foto, id) : '',
        tempo: '', porzioni: '', ingredienti: '', procedimento: '',
        note: testo.trim(),
        stato: 'da-catalogare', voto: 0, ideale: false, baseId: null,
        origine: 'telegram', creata: quando,
      });
    }

    if (m.media_group_id && nuove[0]) album.set(m.media_group_id, nuove[0]);
    aggiunte.push(...nuove);
  } catch (e) {
    console.log(`  ⚠ Messaggio ${m.message_id} saltato: ${e.message}`);
  }
}

db.ricette.push(...aggiunte);
stato.offset = aggiornamenti.at(-1).update_id + 1;

if (aggiunte.length) await writeFile(FILE_DATI, JSON.stringify(db, null, 2) + '\n');
await writeFile(FILE_STATO, JSON.stringify(stato, null, 2) + '\n');

console.log(`Importate ${aggiunte.length} ricette da ${aggiornamenti.length} messaggi.`);
for (const r of aggiunte) console.log(`  + ${r.titolo}`);
