'use strict';

/* ================= Configurazione ================= */

const DATA_PATH = 'data/ricette.json';
const WORKFLOW = 'telegram.yml';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');

function ls(k, v) {
  try {
    if (v === undefined) return localStorage.getItem('ricette.' + k);
    if (v === null) localStorage.removeItem('ricette.' + k);
    else localStorage.setItem('ricette.' + k, v);
  } catch { return null; }
}

function repoDaIndirizzo() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (!m) return { owner: '', repo: '' };
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return { owner: m[1], repo: seg && !seg.includes('.') ? seg : `${m[1]}.github.io` };
}

const cfg = {
  get token() { return ls('token') || ''; },
  get owner() { return ls('owner') || repoDaIndirizzo().owner; },
  get repo() { return ls('repo') || repoDaIndirizzo().repo; },
  get puoModificare() { return !!(this.token && this.owner && this.repo); },
};

/* ================= Icone (Lucide, licenza ISC) ================= */

const svg = (d, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  cappello: svg('<path d="M17 21a1 1 0 0 0 1-1v-5.35c0-.457.316-.844.727-1.041a4 4 0 0 0-2.134-7.589 5 5 0 0 0-9.186 0 4 4 0 0 0-2.134 7.588c.411.198.727.585.727 1.041V20a1 1 0 0 0 1 1Z"/><path d="M6 17h12"/>'),
  giu: svg('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>', 'freccia'),
  impostazioni: svg('<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>'),
  indietro: svg('<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>'),
  piu: svg('<path d="M5 12h14"/><path d="M12 5v14"/>'),
  cerca: svg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  orologio: svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  persone: svg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  esterno: svg('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  spunta: svg('<path d="M20 6 9 17l-5-5"/>'),
  link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  cuore: svg('<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>', 'ico-cuore'),
  chiudi: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  foto: svg('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>'),
  matita: svg('<path d="M12 20h9"/><path d="M16.38 3.62a1 1 0 0 1 3 3L7.37 18.64a2 2 0 0 1-.86.5l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.86z"/>'),
};

/* ================= Animazioni (Motion) ================= */

const riduciMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = [0.22, 1, 0.36, 1];

function anima(el, keyframes, opzioni = {}) {
  const M = window.Motion;
  if (!el || riduciMovimento || !M) return Promise.resolve();
  try { return M.animate(el, keyframes, { duration: 0.25, ease: EASE, ...opzioni }); }
  catch { return Promise.resolve(); }
}

let primaVolta = true;
function entra(contenitore) {
  anima(contenitore, { opacity: [0, 1], transform: ['translateY(6px)', 'none'] }, { duration: 0.22 });
  if (primaVolta) {
    primaVolta = false;
    const schede = $$('.scheda', contenitore).slice(0, 12);
    if (schede.length && window.Motion) {
      anima(schede, { opacity: [0, 1], transform: ['translateY(14px)', 'none'] },
        { duration: 0.4, delay: window.Motion.stagger(0.04, { startDelay: 0.08 }) });
    }
  }
}

/** Freccia che "scende" fuori dal pulsante e rientra dall'alto finché l'importazione è in corso. */
async function animaFreccia(btn) {
  const f = $('.freccia', btn);
  if (!f) return;
  if (riduciMovimento || !window.Motion) { btn.classList.add('pulsa'); return; }
  while (importazioneInCorso && btn.isConnected) {
    await anima(f, { transform: ['translateY(0)', 'translateY(150%)'], opacity: [1, 0] }, { duration: 0.38, ease: [0.55, 0, 0.75, 0.2] });
    await anima(f, { transform: ['translateY(-150%)', 'translateY(0)'], opacity: [0, 1] }, { duration: 0.42, ease: EASE });
    await new Promise(r => setTimeout(r, 120));
  }
}

/* ================= Dati ================= */

let db = { versione: 1, categorie: [], ricette: [] };

function normalizza(d) {
  const out = {
    versione: 1,
    categorie: Array.isArray(d?.categorie) ? d.categorie.filter(Boolean).map(String) : [],
    ricette: Array.isArray(d?.ricette) ? d.ricette : [],
  };
  out.ricette = out.ricette.filter(r => r && r.id).map(r => ({
    titolo: '', categoria: '', tag: [], fonte: '', immagine: '', tempo: '', porzioni: '',
    ingredienti: '', procedimento: '', note: '', stato: 'da-provare', voto: 0,
    ideale: false, baseId: null, ...r,
    tag: Array.isArray(r.tag) ? r.tag : [],
    preferita: !!(r.preferita || r.stato === 'preferita'),
  }));
  return out;
}

const nuovoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const trova = id => db.ricette.find(r => r.id === id);

/* ================= GitHub API ================= */

const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
function b64enc(s) {
  const b = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}${path}`, {
    cache: 'no-store',
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    const msg = {
      401: 'Il token non è valido o è scaduto',
      403: 'Il token non ha i permessi necessari',
      404: 'Repository non trovata: controlla nome e permessi del token',
    }[res.status] || `Errore GitHub (${res.status})`;
    const e = new Error(msg);
    e.status = res.status;
    throw e;
  }
  return res.status === 204 ? null : opts.raw ? res.text() : res.json();
}

async function leggiRemoto() {
  const meta = await gh(`/contents/${DATA_PATH}`);
  const testo = meta.content
    ? b64dec(meta.content)
    : await gh(`/contents/${DATA_PATH}`, { raw: true, headers: { Accept: 'application/vnd.github.raw+json' } });
  return { data: normalizza(JSON.parse(testo)), sha: meta.sha };
}

async function carica() {
  try {
    if (cfg.puoModificare) {
      db = (await leggiRemoto()).data;
    } else {
      const r = await fetch(DATA_PATH, { cache: 'no-store' });
      if (!r.ok) throw new Error('Non trovo il file delle ricette');
      db = normalizza(await r.json());
    }
    ls('cache', JSON.stringify(db));
  } catch (e) {
    const c = ls('cache');
    if (c) {
      db = normalizza(JSON.parse(c));
      toast('Sei offline: vedi le ultime ricette scaricate');
    } else {
      toast(e.message, true);
    }
  }
}

/** Rilegge sempre la versione più recente, applica la modifica e salva (riprova se nel frattempo è cambiato il file). */
async function salva(modifica, messaggio) {
  if (!cfg.puoModificare) throw new Error('Per modificare inserisci il token nelle Impostazioni');
  for (let tentativo = 0; tentativo < 3; tentativo++) {
    const { data, sha } = await leggiRemoto();
    const risultato = modifica(data);
    try {
      await gh(`/contents/${DATA_PATH}`, {
        method: 'PUT',
        body: JSON.stringify({ message: messaggio, content: b64enc(JSON.stringify(data, null, 2) + '\n'), sha }),
      });
      db = data;
      ls('cache', JSON.stringify(db));
      return risultato;
    } catch (e) {
      if (e.status === 409 || e.status === 422) continue;
      throw e;
    }
  }
  throw new Error('Non riesco a salvare, riprova tra poco');
}

const attendi = ms => new Promise(r => setTimeout(r, ms));

/**
 * Avvia la GitHub Action di importazione (da Telegram, oppure di un singolo link),
 * aspetta che finisca e ricarica le ricette. `avanzamento(testo)` riceve messaggi da mostrare.
 */
async function avviaImportazione({ link = '', richiesta = nuovoId() } = {}, avanzamento = () => {}) {
  const elenco = async () => (await gh(`/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=20`)).workflow_runs || [];
  let primaDi;
  try { primaDi = new Set((await elenco()).map(r => r.id)); }
  catch (e) { if (e.status === 403 || e.status === 404) throw new Error('Al token manca il permesso "Actions: Read and write"'); throw e; }

  const info = await gh('');
  await gh(`/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: info.default_branch, inputs: link ? { link, richiesta } : { richiesta } }),
  });
  avanzamento('Avviata, aspetto GitHub…');

  const inizio = Date.now();
  let run = null;
  while (Date.now() - inizio < 5 * 60 * 1000) {
    await attendi(4000);
    try {
      run = (await elenco()).find(r => !primaDi.has(r.id) && (r.display_title || r.name || '').includes(richiesta)) || null;
    } catch { /* rete instabile: riprovo */ }
    if (run?.status === 'completed') break;
    if (run) avanzamento(link ? 'Sto leggendo la ricetta…' : 'Sto controllando il gruppo Telegram…');
  }
  if (run?.status !== 'completed') throw new Error('Ci sta mettendo più del solito: riprova tra qualche minuto');
  if (run.conclusion === 'failure') throw new Error('Qualcosa non ha funzionato: guarda il tab Actions su GitHub');
  await carica();
  return run;
}

/* ================= Utilità ================= */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const senzaAccenti = s => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const righe = s => String(s ?? '').split('\n').map(x => x.trim()).filter(Boolean);
const urlSicuro = u => (/^https?:\/\//i.test(u || '') ? u : '');
const plurale = (n, uno, tanti) => `${n} ${n === 1 ? uno : tanti}`;

const anteprime = {}; // foto appena caricate: le mostro subito, senza aspettare GitHub
function srcImmagine(p) {
  if (anteprime[p]) return anteprime[p];
  if (/^https?:\/\//i.test(p || '')) return p;
  if (/^data\/immagini\/[\w.-]+$/.test(p || '') && cfg.owner) {
    return `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/HEAD/${p}`;
  }
  return '';
}

function normalizzaUrl(u) {
  try {
    const url = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`);
    url.hash = '';
    for (const k of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|igsh|si$|ref$|mibextid)/i.test(k)) url.searchParams.delete(k);
    }
    url.hostname = url.hostname.toLowerCase();
    return url.href.replace(/\/$/, '');
  } catch { return ''; }
}

let toastTimer;
function toast(msg, errore = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (errore ? ' errore' : '');
  anima(t, { opacity: [0, 1], transform: ['translate(-50%, 16px) scale(.96)', 'translate(-50%, 0) scale(1)'] }, { duration: 0.35 });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), errore ? 5000 : 2800);
}

async function conAttesa(btn, fn) {
  const html = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = 'Un attimo…';
  try { return await fn(); }
  catch (e) { toast(e.message, true); }
  finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = html; } }
}

const titoloOrdine = (a, b) => (a.titolo || '').localeCompare(b.titolo || '', 'it', { sensitivity: 'base' });
const barra = (sinistra, destra = '') => `<header class="barra">${sinistra}<span class="spazio"></span>${destra}</header>`;
const indietro = (href = '#/') => `<a class="tondo" href="${href}" aria-label="Indietro">${ICO.indietro}</a>`;

/* ================= Home: tessere delle categorie ================= */

const percorsoCategoria = (cat, tag) => `#/c/${encodeURIComponent(cat || '-')}${tag ? `/${encodeURIComponent(tag)}` : ''}`;
let ultimaLista = '#/';
let ricerca = '';

function cercaRicette(q) {
  const t = senzaAccenti(q.trim());
  return db.ricette
    .filter(r => senzaAccenti([r.titolo, r.ingredienti, r.tag.join(' '), r.note, r.categoria].join(' ')).includes(t))
    .sort(titoloOrdine);
}

function scheda(r, { conCategoria = false } = {}) {
  const img = srcImmagine(r.immagine);
  const base = r.baseId && trova(r.baseId);
  const doppia = r.doppioneDi && trova(r.doppioneDi);
  const sotto = [
    doppia && 'forse ce l\'hai già',
    conCategoria && (r.categoria || 'Senza categoria'),
    base && `variante di ${base.titolo}`,
    !conCategoria && !base && r.tag.slice(0, 3).join(', '),
  ].filter(Boolean).join(', ');
  return `<li><a class="scheda" href="#/r/${esc(r.id)}">
    ${img ? `<img class="miniatura" src="${esc(img)}" alt="" loading="lazy" onerror="this.outerHTML='<span class=&quot;miniatura vuota&quot;></span>'">` : '<span class="miniatura vuota"></span>'}
    <span class="scheda-testo">
      <strong>${r.ideale ? '<span class="stella" title="La mia versione">★</span> ' : ''}${esc(r.titolo || 'Senza titolo')}</strong>
      ${sotto ? `<span class="sotto">${esc(sotto)}</span>` : ''}
    </span>
    ${r.preferita ? `<span class="cuore-mini" aria-label="Preferita">${ICO.cuore}</span>` : ''}
  </a></li>`;
}

const elencoSchede = (lista, opz) => lista.length
  ? `<ul class="lista">${lista.map(r => scheda(r, opz)).join('')}</ul>`
  : '<p class="vuoto">Nessuna ricetta qui.</p>';

function tessere() {
  const conteggio = c => db.ricette.filter(r => r.categoria === c && r.stato !== 'da-catalogare').length;
  const preferite = db.ricette.filter(r => r.preferita).length;
  const senza = db.ricette.filter(r => !r.categoria && r.stato !== 'da-catalogare').length;
  const tessera = (href, nome, n, cls = '') =>
    `<a class="tessera ${cls}" href="${href}"><strong>${esc(nome)}</strong><span>${plurale(n, 'ricetta', 'ricette')}</span></a>`;
  return `<div class="tessere">
    ${preferite ? `<a class="tessera preferite" href="#/preferite">${ICO.cuore}<strong>Le preferite</strong><span>${plurale(preferite, 'ricetta', 'ricette')}</span></a>` : ''}
    ${db.categorie.filter(c => conteggio(c)).map(c => tessera(percorsoCategoria(c), c, conteggio(c))).join('')}
    ${senza ? tessera(percorsoCategoria(''), 'Senza categoria', senza, 'tenue') : ''}
  </div>`;
}

function aggiornaHome() {
  const cont = $('#contenuto-home');
  if (ricerca.trim()) {
    const trovate = cercaRicette(ricerca);
    cont.innerHTML = `<p class="conteggio">${plurale(trovate.length, 'ricetta trovata', 'ricette trovate')}</p>${elencoSchede(trovate, { conCategoria: true })}`;
  } else {
    const nuove = db.ricette.filter(r => r.stato === 'da-catalogare').length;
    cont.innerHTML = `
      ${nuove ? `<a class="avviso-catalogo" href="#/nuove"><span class="numero">${nuove}</span> ${nuove === 1 ? 'ricetta nuova da sistemare' : 'ricette nuove da sistemare'}</a>` : ''}
      ${db.ricette.length ? tessere() : '<p class="vuoto">Il ricettario è vuoto. Aggiungi la prima ricetta con il +</p>'}`;
  }
}

function vistaHome() {
  ultimaLista = '#/';
  app.innerHTML = `
    <header class="testata">
      <span class="logo">${ICO.cappello}</span>
      <span class="azioni-testata">
        ${cfg.puoModificare ? `<button class="tondo pieno ${importazioneInCorso ? 'occupato' : ''}" id="importa" aria-label="Importa le ricette da Telegram">${ICO.giu}</button>` : ''}
        <a class="tondo" href="#/impostazioni" aria-label="Impostazioni">${ICO.impostazioni}</a>
      </span>
      <h1>Il ricettario di mamma</h1>
    </header>
    ${!cfg.puoModificare ? '<p class="nota-info">Puoi solo sfogliare. Per aggiungere ricette inserisci il token nelle <a href="#/impostazioni">Impostazioni</a>.</p>' : ''}
    <label class="cerca">${ICO.cerca}<input id="q" type="search" placeholder="Cerca una ricetta" value="${esc(ricerca)}" autocomplete="off" aria-label="Cerca in tutte le ricette"></label>
    <div id="contenuto-home"></div>
    ${cfg.puoModificare ? `<a class="fab" href="#/aggiungi" aria-label="Aggiungi una ricetta">${ICO.piu}</a>` : ''}`;

  aggiornaHome();
  $('#q').addEventListener('input', e => { ricerca = e.target.value; aggiornaHome(); });
  const imp = $('#importa');
  if (imp) {
    imp.onclick = () => importaDaTelegram();
    if (importazioneInCorso) animaFreccia(imp);
  }
}

/* ================= Elenchi: categoria (+ etichetta), nuove, preferite ================= */

function vistaElenco({ titolo, sottotitolo = '', lista, indietroA = '#/', vuoto = 'Nessuna ricetta qui.', togliFiltro = '' }) {
  ultimaLista = location.hash || '#/';
  app.innerHTML = `
    ${barra(indietro(indietroA))}
    <h2 class="titolo-pagina">${esc(titolo)}</h2>
    ${sottotitolo ? `<p class="filtro-attivo"><span class="etichetta-attiva">${esc(sottotitolo)}${togliFiltro ? `<a href="${togliFiltro}" aria-label="Mostra tutta la categoria">${ICO.chiudi}</a>` : ''}</span></p>` : ''}
    <p class="conteggio">${plurale(lista.length, 'ricetta', 'ricette')}</p>
    ${lista.length ? `<ul class="lista">${lista.map(r => scheda(r)).join('')}</ul>` : `<p class="vuoto">${vuoto}</p>`}
    ${cfg.puoModificare ? `<a class="fab" href="#/aggiungi" aria-label="Aggiungi una ricetta">${ICO.piu}</a>` : ''}`;
}

function vistaCategoria(catCod, tagCod) {
  const cat = catCod === '-' ? '' : catCod;
  const tag = tagCod || '';
  const conTag = r => !tag || r.tag.some(t => senzaAccenti(t) === senzaAccenti(tag));
  const lista = db.ricette
    .filter(r => (r.categoria || '') === cat && r.stato !== 'da-catalogare' && conTag(r))
    .sort(titoloOrdine);
  vistaElenco({
    titolo: cat || 'Senza categoria',
    sottotitolo: tag,
    togliFiltro: tag ? percorsoCategoria(cat) : '',
    lista,
    indietroA: tag ? percorsoCategoria(cat) : '#/',
  });
}

/* ================= Dettaglio ================= */

function vistaRicetta(id) {
  const r = trova(id);
  if (!r) return vistaNonTrovata();
  const img = srcImmagine(r.immagine);
  const base = r.baseId && trova(r.baseId);
  const varianti = db.ricette.filter(x => x.baseId === r.id).sort(titoloOrdine);
  const fonte = urlSicuro(r.fonte);
  const mod = cfg.puoModificare;
  const doppione = r.doppioneDi && trova(r.doppioneDi);
  const info = [
    r.tempo && `<span>${ICO.orologio}${esc(r.tempo)}</span>`,
    r.porzioni && `<span>${ICO.persone}${esc(r.porzioni)}</span>`,
  ].filter(Boolean);
  const cuore = mod
    ? `<button class="tondo cuore ${r.preferita ? 'attivo' : ''}" id="cuore" aria-pressed="${!!r.preferita}" aria-label="${r.preferita ? 'Togli dalle preferite' : 'Aggiungi alle preferite'}">${ICO.cuore}</button>`
    : '';

  app.innerHTML = `
    ${barra(indietro(ultimaLista), cuore)}
    ${img ? `<img class="copertina" src="${esc(img)}" alt="" onerror="this.remove()">` : ''}
    ${r.categoria ? `<a class="categoria-ricetta" href="${percorsoCategoria(r.categoria)}">${esc(r.categoria)}</a>` : ''}
    <h2 class="titolo-ricetta">${r.ideale ? '<span class="stella">★</span> ' : ''}${esc(r.titolo || 'Senza titolo')}</h2>
    ${r.ideale ? '<p class="piccolo">La mia versione</p>' : ''}
    ${base ? `<p class="variante-di">Variante di <a href="#/r/${esc(base.id)}">${esc(base.titolo)}</a></p>` : ''}

    ${doppione && mod ? `
      <section class="riquadro doppione">
        <h3>Forse ce l'hai già</h3>
        <p>Sembra uguale a <a href="#/r/${esc(doppione.id)}">${esc(doppione.titolo)}</a>${doppione.categoria ? ` (${esc(doppione.categoria)})` : ''}.</p>
        <div class="scelte-doppione">
          <button class="bottone pericolo" id="elimina-doppione">Elimina questa</button>
          <button class="bottone secondario" id="tieni-entrambe">Tienile entrambe</button>
        </div>
      </section>` : ''}

    ${r.stato === 'da-catalogare' && mod ? `
      <section class="riquadro catalogo">
        <h3>In che categoria va?</h3>
        ${r.categoria ? `<p class="piccolo">Ti suggerisco ${esc(r.categoria)}: toccala per confermare.</p>` : ''}
        <div class="scelte">${db.categorie.map(c => `<button class="scelta ${c === r.categoria ? 'suggerita' : ''}" data-catalogo="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      </section>` : ''}

    ${info.length ? `<p class="info">${info.join('')}</p>` : ''}
    ${r.tag.length ? `<p class="tag">${r.tag.map(t => `<a href="${r.categoria ? percorsoCategoria(r.categoria, t) : `#/t/${encodeURIComponent(t)}`}">${esc(t)}</a>`).join('')}</p>` : ''}
    ${fonte ? `<a class="bottone secondario" href="${esc(fonte)}" target="_blank" rel="noopener">${ICO.esterno}Apri la ricetta originale</a>` : ''}

    ${r.ingredienti ? `
      <section class="sezione">
        <h3>Ingredienti</h3>
        <p class="piccolo">Tocca un ingrediente per spuntarlo mentre cucini.</p>
        <ul class="ingredienti">${righe(r.ingredienti).map(l => `<li><button class="ingrediente" aria-pressed="false"><span class="casella">${ICO.spunta}</span><span>${esc(l)}</span></button></li>`).join('')}</ul>
      </section>` : ''}
    ${r.procedimento ? `
      <section class="sezione">
        <h3>Procedimento</h3>
        <ol class="passaggi">${righe(r.procedimento).map(l => `<li>${esc(l)}</li>`).join('')}</ol>
      </section>` : ''}
    ${r.note ? `<section class="sezione"><h3>Note</h3><p class="note">${esc(r.note)}</p></section>` : ''}

    ${varianti.length || mod ? `
    <section class="sezione">
      <h3>Varianti</h3>
      ${varianti.length ? `<ul class="lista">${varianti.map(v => scheda(v)).join('')}</ul>` : '<p class="piccolo">Ancora nessuna variante.</p>'}
    </section>` : ''}

    ${mod ? `
      <div class="azioni">
        <a class="bottone" href="#/modifica/${esc(r.id)}">${ICO.matita}Modifica</a>
        <a class="bottone secondario" href="#/variante/${esc(r.id)}">Crea una variante</a>
        ${!r.ideale ? '<button class="bottone secondario" id="ideale">★ Segna come la mia versione</button>' : ''}
        <button class="bottone pericolo" id="elimina">Elimina la ricetta</button>
      </div>` : ''}`;

  $$('.ingrediente').forEach(b => b.onclick = () => {
    const fatto = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(fatto));
    if (fatto) anima($('.casella', b), { transform: ['scale(.6)', 'scale(1.15)', 'scale(1)'] }, { duration: 0.3 });
  });

  const btnCuore = $('#cuore');
  if (btnCuore) btnCuore.onclick = async () => {
    const nuovo = !r.preferita;
    r.preferita = nuovo; // risposta immediata, poi salvo
    btnCuore.classList.toggle('attivo', nuovo);
    btnCuore.setAttribute('aria-pressed', String(nuovo));
    anima($('svg', btnCuore), { transform: ['scale(1)', 'scale(1.35)', 'scale(1)'] }, { duration: 0.35 });
    try {
      await salva(d => { const x = d.ricette.find(y => y.id === id); if (x) x.preferita = nuovo; }, `${nuovo ? 'Preferita' : 'Non più preferita'}: ${r.titolo}`);
      toast(nuovo ? 'Aggiunta alle preferite' : 'Tolta dalle preferite');
    } catch (e) {
      r.preferita = !nuovo;
      btnCuore.classList.toggle('attivo', !nuovo);
      toast(e.message, true);
    }
  };

  $$('[data-catalogo]').forEach(b => b.onclick = () => conAttesa(b, async () => {
    await salva(d => {
      const x = d.ricette.find(y => y.id === id);
      if (x) Object.assign(x, { categoria: b.dataset.catalogo, stato: 'catalogata', modificata: new Date().toISOString() });
    }, `Catalogata: ${r.titolo}`);
    toast(`Messa in ${b.dataset.catalogo}`);
    const altre = db.ricette.filter(x => x.stato === 'da-catalogare');
    if (altre.length && ultimaLista === '#/nuove') location.hash = '#/nuove';
    else vistaRicetta(id);
  }));

  const tieni = $('#tieni-entrambe');
  if (tieni) tieni.onclick = () => conAttesa(tieni, async () => {
    await salva(d => {
      const x = d.ricette.find(y => y.id === id);
      if (x) { x.nonDoppioneDi = [...new Set([...(x.nonDoppioneDi || []), x.doppioneDi])]; delete x.doppioneDi; }
    }, `Non è un doppione: ${r.titolo}`);
    toast('Le tieni entrambe');
    vistaRicetta(id);
  });
  const eliminaDop = $('#elimina-doppione');
  if (eliminaDop) eliminaDop.onclick = () => conAttesa(eliminaDop, async () => {
    const foto = r.immagine;
    await salva(d => {
      d.ricette = d.ricette.filter(x => x.id !== id);
      d.ricette.forEach(x => { if (x.baseId === id) x.baseId = null; });
    }, `Eliminato doppione: ${r.titolo}`);
    eliminaFotoOrfana(foto);
    toast('Doppione eliminato');
    location.hash = ultimaLista === `#/r/${id}` ? '#/' : ultimaLista;
  });

  const ideale = $('#ideale');
  if (ideale) ideale.onclick = () => conAttesa(ideale, async () => {
    await salva(d => { const x = d.ricette.find(y => y.id === id); if (x) x.ideale = true; }, `Versione ideale: ${r.titolo}`);
    toast('Segnata come la tua versione');
    vistaRicetta(id);
  });

  const el = $('#elimina');
  if (el) el.onclick = () => {
    if (!confirm(`Eliminare "${r.titolo}"?`)) return;
    conAttesa(el, async () => {
      await salva(d => {
        d.ricette = d.ricette.filter(x => x.id !== id);
        d.ricette.forEach(x => { if (x.baseId === id) x.baseId = null; });
      }, `Eliminata: ${r.titolo}`);
      eliminaFotoOrfana(r.immagine);
      toast('Ricetta eliminata');
      location.hash = ultimaLista;
    });
  };
}

let importazioneInCorso = false;
async function importaDaTelegram() {
  if (importazioneInCorso) return toast('Sto già importando, un attimo');
  importazioneInCorso = true;
  const prima = new Set(db.ricette.map(r => r.id));
  const btn = $('#importa');
  if (btn) { btn.classList.add('occupato'); animaFreccia(btn); }
  toast('Controllo il gruppo Telegram, ci vuole circa un minuto');
  try {
    await avviaImportazione();
    const nuove = db.ricette.filter(r => !prima.has(r.id)).length;
    toast(nuove ? `${plurale(nuove, 'ricetta nuova', 'ricette nuove')} da catalogare` : 'Nessuna ricetta nuova nel gruppo');
  } catch (e) {
    toast(e.message, true);
  } finally {
    importazioneInCorso = false;
    if (!location.hash || location.hash === '#/') vistaHome();
  }
}


/* ================= Aggiungi (da link o a mano) ================= */

function vistaAggiungi() {
  if (!cfg.puoModificare) return vistaModulo('nuova');
  const condiviso = JSON.parse(sessionStorage.getItem('condiviso') || 'null');
  sessionStorage.removeItem('condiviso');
  const linkIniziale = condiviso?.url || (condiviso?.text?.match(/https?:\/\/\S+/) || [''])[0];

  app.innerHTML = `
    ${barra(indietro())}
    <h2 class="titolo-pagina">Aggiungi una ricetta</h2>
    <form id="dalink" class="riquadro modulo">
      <h3>${ICO.link}Da un link</h3>
      <p class="piccolo">Incolla il link di una ricetta: la leggo e la aggiungo io. Ci vuole circa un minuto.</p>
      <input name="link" type="url" inputmode="url" required placeholder="https://…" value="${esc(linkIniziale)}" aria-label="Link della ricetta">
      <button class="bottone" type="submit">Aggiungi dal link</button>
      <p class="stato-import" id="stato-link" aria-live="polite"></p>
    </form>
    <a class="bottone secondario" href="#/nuova">${ICO.matita}Scrivi la ricetta a mano</a>`;

  $('#dalink').onsubmit = async e => {
    e.preventDefault();
    const link = normalizzaUrl(String(new FormData(e.target).get('link') || '').trim());
    if (!link) return toast('Il link non sembra valido', true);
    const esistente = db.ricette.find(r => normalizzaUrl(r.fonte) === link);
    if (esistente) {
      toast('Questa ricetta è già nel ricettario');
      location.hash = `#/r/${esistente.id}`;
      return;
    }
    const btn = e.target.querySelector('[type=submit]');
    const statoEl = $('#stato-link');
    const richiesta = nuovoId();
    btn.disabled = true;
    btn.textContent = 'Sto aggiungendo…';
    statoEl.textContent = 'Avvio…';
    try {
      await avviaImportazione({ link, richiesta }, t => { if (statoEl.isConnected) statoEl.textContent = t; });
      const r = trova(richiesta) || db.ricette.find(x => normalizzaUrl(x.fonte) === link);
      if (!r) throw new Error('Non sono riuscita ad aggiungere la ricetta, riprova');
      toast(`Aggiunta: ${r.titolo}`);
      if (location.hash === '#/aggiungi') location.hash = `#/r/${r.id}`;
    } catch (err) {
      toast(err.message, true);
      if (statoEl.isConnected) { statoEl.textContent = ''; btn.disabled = false; btn.textContent = 'Aggiungi dal link'; }
    }
  };
}

/* ================= Foto di copertina ================= */

/** Riduce la foto (lato lungo max 1400 px, JPEG) così il caricamento è veloce e la repo resta leggera. */
async function riduciFoto(file) {
  let sorgente = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!sorgente) {
    sorgente = new Image();
    sorgente.src = URL.createObjectURL(file);
    await sorgente.decode();
  }
  const k = Math.min(1, 1400 / Math.max(sorgente.width, sorgente.height));
  const c = document.createElement('canvas');
  c.width = Math.round(sorgente.width * k);
  c.height = Math.round(sorgente.height * k);
  c.getContext('2d').drawImage(sorgente, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Non riesco a leggere questa foto, prova con un\'altra');
  return blob;
}

const blobInBase64 = blob => new Promise((ok, ko) => {
  const fr = new FileReader();
  fr.onload = () => ok(String(fr.result).split(',')[1]);
  fr.onerror = () => ko(new Error('Non riesco a leggere la foto'));
  fr.readAsDataURL(blob);
});

async function caricaFoto(blob, titolo) {
  const percorso = `data/immagini/${nuovoId()}.jpg`;
  await gh(`/contents/${percorso}`, {
    method: 'PUT',
    body: JSON.stringify({ message: `Foto: ${titolo}`, content: await blobInBase64(blob) }),
  });
  anteprime[percorso] = URL.createObjectURL(blob);
  return percorso;
}

/** Cancella dalla repo una foto che nessuna ricetta usa più (se non riesce, pazienza). */
async function eliminaFotoOrfana(percorso) {
  if (!/^data\/immagini\/[\w.-]+$/.test(percorso || '')) return;
  if (db.ricette.some(r => r.immagine === percorso || r.trascrizione?.immagini?.includes(percorso))) return;
  try {
    const { sha } = await gh(`/contents/${percorso}`);
    await gh(`/contents/${percorso}`, { method: 'DELETE', body: JSON.stringify({ message: 'Foto non più usata', sha }) });
  } catch { /* non importa */ }
}

/* ================= Modulo ================= */

function vistaModulo(modo, id) {
  if (!cfg.puoModificare) {
    app.innerHTML = `${barra(indietro())}
      <p class="nota-info">Per aggiungere ricette inserisci prima il token nelle <a href="#/impostazioni">Impostazioni</a>.</p>`;
    return;
  }
  let r;
  if (modo === 'modifica') {
    r = trova(id);
    if (!r) return vistaNonTrovata();
  } else if (modo === 'variante') {
    const base = trova(id);
    if (!base) return vistaNonTrovata();
    r = { ...base, id: null, titolo: `${base.titolo} (variante)`, baseId: base.id, ideale: false, preferita: false, stato: 'catalogata', tag: [...base.tag] };
  } else {
    const daCategoria = decodeURIComponent((ultimaLista.match(/^#\/c\/([^/]+)/) || [])[1] || '');
    r = { id: null, titolo: '', categoria: daCategoria === '-' ? '' : daCategoria, tag: [], fonte: '', immagine: '', tempo: '', porzioni: '',
      ingredienti: '', procedimento: '', note: '', stato: 'catalogata', ideale: false, baseId: null };
    const condiviso = JSON.parse(sessionStorage.getItem('condiviso') || 'null');
    sessionStorage.removeItem('condiviso');
    if (condiviso) Object.assign(r, daCondivisione(condiviso));
  }

  const altre = db.ricette.filter(x => x.id !== r.id).sort(titoloOrdine);
  const titoloPagina = { modifica: 'Modifica la ricetta', variante: 'Nuova variante', nuova: 'Nuova ricetta' }[modo];
  const opz = (val, lab, sel) => `<option value="${esc(val)}" ${val === sel ? 'selected' : ''}>${esc(lab)}</option>`;

  app.innerHTML = `
    ${barra(indietro(r.id ? `#/r/${esc(r.id)}` : '#/aggiungi'))}
    <h2 class="titolo-pagina">${titoloPagina}</h2>
    <form id="modulo" class="modulo">
      <label>Nome della ricetta<input name="titolo" required value="${esc(r.titolo)}"></label>
      <label>Categoria
        <select name="categoria">${opz('', 'Scegli una categoria', r.categoria)}${db.categorie.map(c => opz(c, c, r.categoria)).join('')}
        ${r.categoria && !db.categorie.includes(r.categoria) ? opz(r.categoria, r.categoria, r.categoria) : ''}</select></label>
      <label>Ingredienti <small>uno per riga</small><textarea name="ingredienti" rows="7">${esc(r.ingredienti)}</textarea></label>
      <label>Procedimento <small>un passaggio per riga</small><textarea name="procedimento" rows="8">${esc(r.procedimento)}</textarea></label>
      <div class="affiancati">
        <label>Tempo<input name="tempo" value="${esc(r.tempo)}" placeholder="40 min"></label>
        <label>Porzioni<input name="porzioni" value="${esc(r.porzioni)}" placeholder="4 persone"></label>
      </div>
      <label>Note <small>${r.baseId ? 'cosa cambia in questa variante?' : 'consigli, varianti, conservazione'}</small><textarea name="note" rows="4">${esc(r.note)}</textarea></label>
      <label>Etichette <small>separate da virgola, per esempio: risotto, pasta fresca, veloce. Toccandole nella ricetta trovi le altre uguali</small><input name="tag" value="${esc(r.tag.join(', '))}"></label>
      <label class="spunta"><input type="checkbox" name="preferita" ${r.preferita ? 'checked' : ''}> Tra le preferite</label>
      <label class="spunta"><input type="checkbox" name="ideale" ${r.ideale ? 'checked' : ''}> È la mia versione ideale</label>
      <label>È una variante di
        <select name="baseId">${opz('', 'No, è una ricetta a sé', r.baseId || '')}${altre.map(x => opz(x.id, x.titolo, r.baseId || '')).join('')}</select></label>
      <label>Link alla ricetta originale<input name="fonte" type="url" inputmode="url" value="${esc(r.fonte)}" placeholder="https://…"></label>
      <div class="campo-foto">
        <span class="etichetta-campo">Foto di copertina</span>
        <div class="anteprima-foto" id="anteprima-foto">${srcImmagine(r.immagine) ? `<img src="${esc(srcImmagine(r.immagine))}" alt="">` : '<span class="senza-foto">Nessuna foto</span>'}</div>
        <div class="azioni-foto">
          <label class="bottone secondario">${ICO.foto}<span id="testo-scegli">${r.immagine ? 'Cambia foto' : 'Scegli una foto'}</span><input type="file" accept="image/*" id="file-foto" hidden></label>
          <button type="button" class="bottone secondario" id="togli-foto" ${r.immagine ? '' : 'hidden'}>Togli la foto</button>
        </div>
        <details class="avanzate">
          <summary>Oppure incolla il link di una foto</summary>
          <input name="immagine" value="${esc(r.immagine)}" placeholder="https://…" aria-label="Link di una foto">
        </details>
      </div>
      <button class="bottone" type="submit">Salva la ricetta</button>
    </form>`;

  let nuovaFoto = null;
  const anteprima = $('#anteprima-foto');
  const campoLink = $('[name=immagine]');
  $('#file-foto').onchange = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      nuovaFoto = await riduciFoto(file);
      anteprima.innerHTML = `<img src="${URL.createObjectURL(nuovaFoto)}" alt="">`;
      anima($('img', anteprima), { opacity: [0, 1], transform: ['scale(.97)', 'none'] }, { duration: 0.3 });
      campoLink.value = '';
      $('#togli-foto').hidden = false;
      $('#testo-scegli').textContent = 'Cambia foto';
    } catch (err) { toast(err.message, true); }
  };
  $('#togli-foto').onclick = () => {
    nuovaFoto = null;
    campoLink.value = '';
    anteprima.innerHTML = '<span class="senza-foto">Nessuna foto</span>';
    $('#togli-foto').hidden = true;
    $('#testo-scegli').textContent = 'Scegli una foto';
  };

  $('#modulo').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const v = k => String(f.get(k) || '').trim();
    const dati = {
      titolo: v('titolo'), categoria: v('categoria'),
      tag: v('tag').split(',').map(t => t.trim()).filter(Boolean),
      fonte: v('fonte'), immagine: v('immagine'), tempo: v('tempo'), porzioni: v('porzioni'),
      ingredienti: v('ingredienti'), procedimento: v('procedimento'), note: v('note'),
      stato: dati_stato(r, v('categoria')),
      preferita: f.get('preferita') === 'on',
      ideale: f.get('ideale') === 'on', baseId: v('baseId') || null,
      modificata: new Date().toISOString(),
    };
    const btn = e.target.querySelector('[type=submit]');
    conAttesa(btn, async () => {
      const fotoPrima = r.id ? (trova(r.id)?.immagine || '') : '';
      if (nuovaFoto) dati.immagine = await caricaFoto(nuovaFoto, dati.titolo);
      const idSalvato = await salva(d => {
        const esistente = r.id && d.ricette.find(x => x.id === r.id);
        if (esistente) { Object.assign(esistente, dati); return esistente.id; }
        const nuova = { id: nuovoId(), creata: new Date().toISOString(), ...(r.origine ? { origine: r.origine } : {}), ...dati };
        d.ricette.push(nuova);
        return nuova.id;
      }, `${r.id ? 'Modificata' : 'Aggiunta'}: ${dati.titolo}`);
      toast('Ricetta salvata');
      if (fotoPrima && fotoPrima !== dati.immagine) eliminaFotoOrfana(fotoPrima);
      location.hash = `#/r/${idSalvato}`;
    });
  };
}

/** Una ricetta "da sistemare" esce dalla casella appena le si dà una categoria. */
function dati_stato(r, categoria) {
  if (r.stato === 'da-catalogare' && !categoria) return 'da-catalogare';
  return r.stato === 'da-catalogare' ? 'catalogata' : (r.stato || 'catalogata');
}

/** Precompila il modulo con ciò che arriva da "Condividi" senza link (solo testo). */
function daCondivisione({ title = '', text = '' }) {
  const pulito = text.trim();
  return { titolo: (title || righe(pulito)[0] || '').slice(0, 120), note: pulito, stato: 'da-catalogare', origine: 'condivisione' };
}

/* ================= Impostazioni ================= */

function vistaImpostazioni() {
  const collegato = cfg.puoModificare;
  const auto = repoDaIndirizzo();
  const campi = `
      <label>Token <small>resta salvato solo su questo telefono</small>
        <input name="token" type="password" value="${esc(cfg.token)}" autocomplete="off" placeholder="github_pat_…"></label>
      <details class="avanzate" ${!auto.owner ? 'open' : ''}>
        <summary>Utente e repository</summary>
        <label>Utente GitHub<input name="owner" value="${esc(cfg.owner)}" autocapitalize="off" autocomplete="off"></label>
        <label>Nome della repository<input name="repo" value="${esc(cfg.repo)}" autocapitalize="off" autocomplete="off"></label>
      </details>
      <button class="bottone" type="submit">Salva e prova il collegamento</button>`;

  app.innerHTML = `
    ${barra(indietro())}
    <h2 class="titolo-pagina">Impostazioni</h2>
    ${collegato ? `
    <section class="riquadro collegato">
      <span class="spunta-ok">${ICO.spunta}</span>
      <div>
        <h3>Collegato</h3>
        <p class="piccolo">Puoi aggiungere, modificare e importare ricette da questo telefono.</p>
      </div>
    </section>
    <details class="riquadro avanzate esterno">
      <summary>Cambia il collegamento</summary>
      <p class="piccolo">Serve solo se il token è scaduto o va sostituito.</p>
      <form id="conn" class="modulo">${campi}
        <button class="bottone pericolo" type="button" id="esci">Togli il token da questo telefono</button>
      </form>
    </details>` : `
    <form id="conn" class="riquadro modulo">
      <h3>Collegamento a GitHub</h3>
      <p class="piccolo">Incolla il token per poter aggiungere e modificare le ricette.</p>
      ${campi}
    </form>`}
    ${collegato ? `
    <form id="cat" class="riquadro modulo">
      <h3>Categorie</h3>
      <label>Una per riga<textarea name="categorie" rows="9">${esc(db.categorie.join('\n'))}</textarea></label>
      <button class="bottone" type="submit">Salva le categorie</button>
    </form>` : ''}`;

  $('#conn').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    ['owner', 'repo', 'token'].forEach(k => ls(k, String(f.get(k) || '').trim() || null));
    conAttesa(e.target.querySelector('[type=submit]'), async () => {
      await leggiRemoto();
      toast('Collegamento riuscito');
      await carica();
      vistaImpostazioni();
    });
  };
  const esci = $('#esci');
  if (esci) esci.onclick = () => {
    if (!confirm('Togliere il token? Da questo telefono non si potranno più aggiungere ricette finché non lo reinserisci.')) return;
    ls('token', null); toast('Token tolto'); vistaImpostazioni();
  };

  const cat = $('#cat');
  if (cat) cat.onsubmit = e => {
    e.preventDefault();
    const lista = [...new Set(righe(new FormData(e.target).get('categorie')))];
    conAttesa(e.target.querySelector('[type=submit]'), async () => {
      await salva(d => { d.categorie = lista; }, 'Categorie aggiornate');
      toast('Categorie salvate');
    });
  };
}

function vistaNonTrovata() {
  app.innerHTML = `${barra(indietro())}<p class="vuoto">Questa ricetta non c'è più.</p>`;
}

/* ================= Avvio ================= */

function instrada() {
  const [, rotta = '', id] = location.hash.split('/');
  window.scrollTo(0, 0);
  const parti = location.hash.split('/').map(x => { try { return decodeURIComponent(x); } catch { return x; } });
  if (rotta === 'r') vistaRicetta(id);
  else if (rotta === 'c') vistaCategoria(parti[2] || '-', parti[3]);
  else if (rotta === 't') vistaElenco({ titolo: parti[2] || '', lista: db.ricette.filter(r => r.tag.some(t => senzaAccenti(t) === senzaAccenti(parti[2] || ''))).sort(titoloOrdine) });
  else if (rotta === 'nuove') vistaElenco({ titolo: 'Ricette nuove da sistemare', lista: db.ricette.filter(r => r.stato === 'da-catalogare').sort(titoloOrdine), vuoto: 'Tutte sistemate.' });
  else if (rotta === 'preferite') vistaElenco({ titolo: 'Le preferite', lista: db.ricette.filter(r => r.preferita).sort(titoloOrdine), vuoto: 'Tocca il cuore in una ricetta per aggiungerla qui.' });
  else if (rotta === 'modifica' || rotta === 'variante') vistaModulo(rotta, id);
  else if (rotta === 'nuova') vistaModulo('nuova');
  else if (rotta === 'aggiungi') vistaAggiungi();
  else if (rotta === 'impostazioni') vistaImpostazioni();
  else vistaHome();
  entra(app);
}

(async function avvio() {
  // Arrivo da "Condividi" (Android)
  const p = new URLSearchParams(location.search);
  if (p.has('url') || p.has('text') || p.has('title')) {
    sessionStorage.setItem('condiviso', JSON.stringify({ title: p.get('title') || '', text: p.get('text') || '', url: p.get('url') || '' }));
    const conLink = /https?:\/\//i.test((p.get('url') || '') + (p.get('text') || ''));
    history.replaceState(null, '', location.pathname + (conLink ? '#/aggiungi' : '#/nuova'));
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  await carica();
  window.addEventListener('hashchange', instrada);
  instrada();
})();
