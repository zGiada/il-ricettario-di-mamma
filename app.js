'use strict';

/* ================= Configurazione ================= */

const DATA_PATH = 'data/ricette.json';
const WORKFLOW = 'telegram.yml';
const STATI = {
  'da-catalogare': 'Da catalogare',
  'da-provare': 'Da provare',
  'provata': 'Provata',
  'preferita': 'Preferita',
};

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

/* ================= Dati ================= */

let db = { versione: 1, categorie: [], ricette: [] };
const filtro = { q: '', categoria: '', stato: '' };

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
      toast('Sei offline: mostro le ultime ricette scaricate');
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

/* ================= Utilità ================= */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const senzaAccenti = s => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const righe = s => String(s ?? '').split('\n').map(x => x.trim()).filter(Boolean);
const urlSicuro = u => (/^https?:\/\//i.test(u || '') ? u : '');

function srcImmagine(p) {
  if (/^https?:\/\//i.test(p || '')) return p;
  if (/^data\/immagini\/[\w.-]+$/.test(p || '') && cfg.owner) {
    return `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/HEAD/${p}`;
  }
  return '';
}

let toastTimer;
function toast(msg, errore = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (errore ? ' errore' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), errore ? 5000 : 2500);
}

async function conAttesa(btn, fn) {
  const testo = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Un attimo…';
  try { return await fn(); }
  catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = testo; }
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
  if (run?.status !== 'completed') throw new Error('Ci sta mettendo più del solito: premi ↻ tra qualche minuto');
  if (run.conclusion === 'failure') throw new Error('Qualcosa non ha funzionato: guarda il tab Actions su GitHub');
  await carica();
  return run;
}

const titoloOrdine = (a, b) => (a.titolo || '').localeCompare(b.titolo || '', 'it', { sensitivity: 'base' });

/* ================= Lista ================= */

function filtra() {
  const q = senzaAccenti(filtro.q.trim());
  return db.ricette
    .filter(r => !filtro.categoria || r.categoria === filtro.categoria)
    .filter(r => !filtro.stato || (filtro.stato === 'ideale' ? r.ideale : r.stato === filtro.stato))
    .filter(r => !q || senzaAccenti([r.titolo, r.ingredienti, r.tag.join(' '), r.note, r.categoria].join(' ')).includes(q))
    .sort(titoloOrdine);
}

function card(r) {
  const img = srcImmagine(r.immagine);
  const base = r.baseId && trova(r.baseId);
  const meta = [r.categoria || 'Senza categoria', STATI[r.stato]].filter(Boolean);
  return `<li><a class="card" href="#/r/${esc(r.id)}">
    ${img ? `<img src="${esc(img)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=ph aria-hidden=true>🍽</div>'">` : '<div class="ph" aria-hidden="true">🍽</div>'}
    <div class="card-testo">
      <strong>${r.ideale ? '⭐ ' : ''}${esc(r.titolo || 'Senza titolo')}</strong>
      <span class="meta">${meta.map(esc).join(' · ')}</span>
      ${base ? `<span class="meta">Variante di ${esc(base.titolo)}</span>` : ''}
    </div></a></li>`;
}

function aggiornaLista() {
  const lista = filtra();
  $('#lista').innerHTML = lista.length
    ? lista.map(card).join('')
    : `<p class="vuoto">${db.ricette.length ? 'Nessuna ricetta trovata' : 'Ancora nessuna ricetta. Aggiungine una con il +'}</p>`;
  $('#conteggio').textContent = `${lista.length} ricett${lista.length === 1 ? 'a' : 'e'}`;
}

function vistaLista() {
  const daCat = db.ricette.filter(r => r.stato === 'da-catalogare').length;
  const chipStati = [['', 'Tutte'], ...Object.entries(STATI), ['ideale', '⭐ Mie versioni']];
  app.innerHTML = `
    <header class="top">
      <h1>Le ricette</h1>
      ${cfg.puoModificare
        ? '<button class="pill-btn" id="importa">⬇ Telegram</button>'
        : '<button class="icon-btn" id="aggiorna" aria-label="Aggiorna">↻</button>'}
      <a class="icon-btn" href="#/impostazioni" aria-label="Impostazioni">⚙</a>
    </header>
    ${!cfg.puoModificare ? '<p class="avviso">Solo consultazione. Per aggiungere ricette inserisci il token in <a href="#/impostazioni">Impostazioni</a>.</p>' : ''}
    <input id="q" class="cerca" type="search" placeholder="Cerca per nome o ingrediente…" value="${esc(filtro.q)}" autocomplete="off">
    <div class="chips">${['', ...db.categorie].map(c =>
      `<button class="chip ${filtro.categoria === c ? 'on' : ''}" data-cat="${esc(c)}">${c ? esc(c) : 'Tutte le categorie'}</button>`).join('')}</div>
    <div class="chips">${chipStati.map(([k, v]) =>
      `<button class="chip piccolo ${filtro.stato === k ? 'on' : ''}" data-stato="${k}">${esc(v)}</button>`).join('')}</div>
    ${daCat && filtro.stato !== 'da-catalogare'
      ? `<button class="banner" data-stato-vai>📥 ${daCat} ricett${daCat === 1 ? 'a' : 'e'} da catalogare</button>` : ''}
    <p class="conteggio" id="conteggio"></p>
    <ul class="cards" id="lista"></ul>
    ${cfg.puoModificare ? '<a class="fab" href="#/aggiungi" aria-label="Aggiungi ricetta">+</a>' : ''}`;

  aggiornaLista();
  $('#q').addEventListener('input', e => { filtro.q = e.target.value; aggiornaLista(); });
  $$('[data-cat]').forEach(b => b.onclick = () => { filtro.categoria = b.dataset.cat; vistaLista(); });
  $$('[data-stato]').forEach(b => b.onclick = () => { filtro.stato = b.dataset.stato; vistaLista(); });
  const vai = $('[data-stato-vai]');
  if (vai) vai.onclick = () => { filtro.stato = 'da-catalogare'; filtro.categoria = ''; vistaLista(); };
  const agg = $('#aggiorna');
  if (agg) agg.onclick = async () => { await conAttesa(agg, carica); vistaLista(); };
  const imp = $('#importa');
  if (imp) imp.onclick = () => importaDaTelegram(imp);
}

let importazioneInCorso = false;
async function importaDaTelegram(btn) {
  if (importazioneInCorso) return toast('Sto già importando, un attimo…');
  importazioneInCorso = true;
  const prima = new Set(db.ricette.map(r => r.id));
  btn.disabled = true;
  btn.textContent = '⏳ Importo…';
  toast('Controllo il gruppo Telegram: ci vuole circa un minuto');
  try {
    await avviaImportazione({}, () => {});
    const nuove = db.ricette.filter(r => !prima.has(r.id)).length;
    toast(nuove ? `📥 ${nuove} nuov${nuove === 1 ? 'a ricetta' : 'e ricette'} da catalogare` : 'Nessuna ricetta nuova nel gruppo');
  } catch (e) {
    toast(e.message, true);
  } finally {
    importazioneInCorso = false;
    if (!location.hash || location.hash === '#/') vistaLista();
  }
}

/* ================= Dettaglio ================= */

function vistaRicetta(id) {
  const r = trova(id);
  if (!r) return vistaNonTrovata();
  const img = srcImmagine(r.immagine);
  const base = r.baseId && trova(r.baseId);
  const varianti = db.ricette.filter(x => x.baseId === r.id).sort(titoloOrdine);
  const fonte = urlSicuro(r.fonte);
  const info = [r.tempo && `⏱ ${r.tempo}`, r.porzioni && `🍽 ${r.porzioni}`].filter(Boolean);
  const mod = cfg.puoModificare;

  app.innerHTML = `
    <header class="top"><a class="icon-btn" href="#/" aria-label="Indietro">←</a><span class="top-titolo">${esc(r.categoria || 'Ricetta')}</span></header>
    ${img ? `<img class="hero" src="${esc(img)}" alt="" onerror="this.remove()">` : ''}
    <h2 class="titolo">${r.ideale ? '⭐ ' : ''}${esc(r.titolo || 'Senza titolo')}</h2>
    <p class="meta">${esc(STATI[r.stato] || '')}${r.voto ? ' · ' + '★'.repeat(r.voto) + '☆'.repeat(5 - r.voto) : ''}${r.ideale ? ' · La mia versione' : ''}</p>
    ${base ? `<p class="variante-di">Variante di <a href="#/r/${esc(base.id)}">${esc(base.titolo)}</a></p>` : ''}

    ${r.stato === 'da-catalogare' && mod ? `
      <section class="catalogo">
        <p><strong>In che categoria va?</strong>${r.categoria ? ` <span class="piccolo">(suggerita: ${esc(r.categoria)})</span>` : ''}</p>
        <div class="chips wrap">${db.categorie.map(c => `<button class="chip ${c === r.categoria ? 'on' : ''}" data-catalogo="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      </section>` : ''}

    ${r.tag.length ? `<div class="tags">${r.tag.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
    ${info.length ? `<p class="info">${info.map(esc).join('&nbsp;&nbsp;')}</p>` : ''}
    ${fonte ? `<a class="btn secondario largo" href="${esc(fonte)}" target="_blank" rel="noopener">Apri la ricetta originale ↗</a>` : ''}

    ${r.ingredienti ? `<h3>Ingredienti</h3><ul class="ingr">${righe(r.ingredienti).map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
    ${r.procedimento ? `<h3>Procedimento</h3><ol class="proc">${righe(r.procedimento).map(l => `<li>${esc(l)}</li>`).join('')}</ol>` : ''}
    ${r.note ? `<h3>Note</h3><p class="note">${esc(r.note)}</p>` : ''}

    <h3>Varianti</h3>
    ${varianti.length ? `<ul class="cards">${varianti.map(card).join('')}</ul>` : '<p class="vuoto piccolo">Nessuna variante</p>'}

    ${mod ? `
      <div class="azioni">
        <a class="btn" href="#/modifica/${esc(r.id)}">Modifica</a>
        <a class="btn secondario" href="#/variante/${esc(r.id)}">Crea una variante</a>
        ${!r.ideale ? '<button class="btn secondario" id="ideale">⭐ Segna come mia versione ideale</button>' : ''}
        <button class="btn pericolo" id="elimina">Elimina</button>
      </div>` : ''}`;

  $$('[data-catalogo]').forEach(b => b.onclick = () => conAttesa(b, async () => {
    await salva(d => {
      const x = d.ricette.find(y => y.id === id);
      if (x) Object.assign(x, { categoria: b.dataset.catalogo, stato: 'da-provare', modificata: new Date().toISOString() });
    }, `Catalogata: ${r.titolo}`);
    toast('Catalogata ✓');
    vistaRicetta(id);
  }));

  const ideale = $('#ideale');
  if (ideale) ideale.onclick = () => conAttesa(ideale, async () => {
    await salva(d => { const x = d.ricette.find(y => y.id === id); if (x) x.ideale = true; }, `Versione ideale: ${r.titolo}`);
    toast('Segnata come tua versione ⭐');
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
      toast('Ricetta eliminata');
      location.hash = '#/';
    });
  };
}

/* ================= Aggiungi (da link o a mano) ================= */

function vistaAggiungi() {
  if (!cfg.puoModificare) return vistaModulo('nuova');
  const condiviso = JSON.parse(sessionStorage.getItem('condiviso') || 'null');
  sessionStorage.removeItem('condiviso');
  const linkIniziale = condiviso?.url || (condiviso?.text?.match(/https?:\/\/\S+/) || [''])[0];

  app.innerHTML = `
    <header class="top"><a class="icon-btn" href="#/" aria-label="Indietro">←</a><h1>Aggiungi ricetta</h1></header>
    <form id="dalink" class="modulo">
      <h3>🔗 Da un link</h3>
      <p class="piccolo">Incolla il link di una ricetta: la leggo e la aggiungo io. Ci vuole circa un minuto.</p>
      <label>Link<input name="link" type="url" inputmode="url" required placeholder="https://…" value="${esc(linkIniziale)}"></label>
      <button class="btn largo" type="submit">Aggiungi dal link</button>
      <p class="stato-import" id="stato-link" aria-live="polite"></p>
    </form>
    <p class="oppure">oppure</p>
    <a class="btn secondario largo" href="#/nuova">✍️ Scrivi la ricetta a mano</a>`;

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
    btn.textContent = '⏳ Sto aggiungendo…';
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

/* ================= Modulo ================= */

function vistaModulo(modo, id) {
  if (!cfg.puoModificare) {
    app.innerHTML = `<header class="top"><a class="icon-btn" href="#/">←</a><h1>Nuova ricetta</h1></header>
      <p class="avviso">Per aggiungere ricette inserisci prima il token in <a href="#/impostazioni">Impostazioni</a>.</p>`;
    return;
  }
  let r;
  if (modo === 'modifica') {
    r = trova(id);
    if (!r) return vistaNonTrovata();
  } else if (modo === 'variante') {
    const base = trova(id);
    if (!base) return vistaNonTrovata();
    r = { ...base, id: null, titolo: `${base.titolo} (variante)`, baseId: base.id, ideale: false, stato: 'da-provare', voto: 0, tag: [...base.tag] };
  } else {
    r = { id: null, titolo: '', categoria: filtro.categoria, tag: [], fonte: '', immagine: '', tempo: '', porzioni: '',
      ingredienti: '', procedimento: '', note: '', stato: 'da-provare', voto: 0, ideale: false, baseId: null };
    const condiviso = JSON.parse(sessionStorage.getItem('condiviso') || 'null');
    sessionStorage.removeItem('condiviso');
    if (condiviso) Object.assign(r, daCondivisione(condiviso));
  }

  const altre = db.ricette.filter(x => x.id !== r.id).sort(titoloOrdine);
  const titoloPagina = { modifica: 'Modifica ricetta', variante: 'Nuova variante', nuova: 'Nuova ricetta' }[modo];
  const opz = (val, lab, sel) => `<option value="${esc(val)}" ${val === sel ? 'selected' : ''}>${esc(lab)}</option>`;

  app.innerHTML = `
    <header class="top"><a class="icon-btn" href="${r.id ? `#/r/${esc(r.id)}` : '#/'}" aria-label="Annulla">←</a><h1>${titoloPagina}</h1></header>
    <form id="modulo" class="modulo">
      <label>Nome della ricetta *<input name="titolo" required value="${esc(r.titolo)}"></label>
      <label>Categoria
        <select name="categoria">${opz('', '— Scegli —', r.categoria)}${db.categorie.map(c => opz(c, c, r.categoria)).join('')}
        ${r.categoria && !db.categorie.includes(r.categoria) ? opz(r.categoria, r.categoria, r.categoria) : ''}</select></label>
      <label>Etichette <small>(separate da virgola: es. veloce, senza forno, zucchine)</small><input name="tag" value="${esc(r.tag.join(', '))}"></label>
      <label>Link alla ricetta originale<input name="fonte" type="url" inputmode="url" value="${esc(r.fonte)}" placeholder="https://…"></label>
      <label>Link a una foto<input name="immagine" value="${esc(r.immagine)}" placeholder="https://…"></label>
      <div class="due">
        <label>Tempo<input name="tempo" value="${esc(r.tempo)}" placeholder="es. 40 min"></label>
        <label>Porzioni<input name="porzioni" value="${esc(r.porzioni)}" placeholder="es. 4 persone"></label>
      </div>
      <label>Ingredienti <small>(uno per riga)</small><textarea name="ingredienti" rows="7">${esc(r.ingredienti)}</textarea></label>
      <label>Procedimento <small>(un passaggio per riga)</small><textarea name="procedimento" rows="8">${esc(r.procedimento)}</textarea></label>
      <label>Note <small>${r.baseId ? '(cosa cambia in questa variante?)' : ''}</small><textarea name="note" rows="4">${esc(r.note)}</textarea></label>
      <div class="due">
        <label>Stato<select name="stato">${Object.entries(STATI).map(([k, v]) => opz(k, v, r.stato)).join('')}</select></label>
        <label>Voto<select name="voto">${[0, 1, 2, 3, 4, 5].map(n => opz(String(n), n ? '★'.repeat(n) : 'Nessuno', String(r.voto || 0))).join('')}</select></label>
      </div>
      <label class="check"><input type="checkbox" name="ideale" ${r.ideale ? 'checked' : ''}> ⭐ È la mia versione ideale</label>
      <label>È una variante di…
        <select name="baseId">${opz('', '— No, è una ricetta a sé —', r.baseId || '')}${altre.map(x => opz(x.id, x.titolo, r.baseId || '')).join('')}</select></label>
      <button class="btn largo" type="submit">Salva</button>
    </form>`;

  $('#modulo').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const v = k => String(f.get(k) || '').trim();
    const dati = {
      titolo: v('titolo'), categoria: v('categoria'),
      tag: v('tag').split(',').map(t => t.trim()).filter(Boolean),
      fonte: v('fonte'), immagine: v('immagine'), tempo: v('tempo'), porzioni: v('porzioni'),
      ingredienti: v('ingredienti'), procedimento: v('procedimento'), note: v('note'),
      stato: v('stato') || 'da-provare', voto: Number(v('voto')) || 0,
      ideale: f.get('ideale') === 'on', baseId: v('baseId') || null,
      modificata: new Date().toISOString(),
    };
    const btn = e.target.querySelector('[type=submit]');
    conAttesa(btn, async () => {
      const idSalvato = await salva(d => {
        const esistente = r.id && d.ricette.find(x => x.id === r.id);
        if (esistente) { Object.assign(esistente, dati); return esistente.id; }
        const nuova = { id: nuovoId(), creata: new Date().toISOString(), ...(r.origine ? { origine: r.origine } : {}), ...dati };
        d.ricette.push(nuova);
        return nuova.id;
      }, `${r.id ? 'Modificata' : 'Aggiunta'}: ${dati.titolo}`);
      toast('Salvata ✓');
      location.hash = `#/r/${idSalvato}`;
    });
  };
}

/** Precompila il modulo con ciò che arriva da "Condividi" (es. da Telegram o Chrome). */
function daCondivisione({ title = '', text = '', url = '' }) {
  const trovato = url || (text.match(/https?:\/\/[^\s]+/) || [''])[0];
  const pulito = text.replace(trovato, '').trim();
  const primaRiga = righe(pulito)[0] || '';
  let titolo = title;
  if (!titolo && trovato) {
    try {
      const seg = new URL(trovato).pathname.split('/').filter(Boolean).pop() || '';
      if (/[-_]/.test(seg)) {
        titolo = decodeURIComponent(seg).replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').replace(/\b\d{3,}\b/g, '').trim();
        titolo = titolo.charAt(0).toUpperCase() + titolo.slice(1);
      }
    } catch { /* niente */ }
  }
  titolo ||= primaRiga;
  return { titolo: titolo.slice(0, 120), fonte: trovato, note: pulito, stato: 'da-catalogare', origine: 'condivisione' };
}

/* ================= Impostazioni ================= */

function vistaImpostazioni() {
  app.innerHTML = `
    <header class="top"><a class="icon-btn" href="#/" aria-label="Indietro">←</a><h1>Impostazioni</h1></header>
    <form id="conn" class="modulo">
      <h3>Collegamento a GitHub</h3>
      <label>Utente GitHub<input name="owner" value="${esc(cfg.owner)}" autocapitalize="off"></label>
      <label>Nome repository<input name="repo" value="${esc(cfg.repo)}" autocapitalize="off"></label>
      <label>Token <small>(resta salvato solo su questo dispositivo)</small>
        <input name="token" type="password" value="${esc(cfg.token)}" autocomplete="off" placeholder="github_pat_…"></label>
      <button class="btn largo" type="submit">Salva e prova</button>
      ${cfg.token ? '<button class="btn secondario largo" type="button" id="esci">Rimuovi token da questo dispositivo</button>' : ''}
    </form>
    ${cfg.puoModificare ? `
    <form id="cat" class="modulo">
      <h3>Categorie</h3>
      <label>Una per riga<textarea name="categorie" rows="9">${esc(db.categorie.join('\n'))}</textarea></label>
      <button class="btn largo" type="submit">Salva categorie</button>
    </form>
` : ''}`;

  $('#conn').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    ['owner', 'repo', 'token'].forEach(k => ls(k, String(f.get(k) || '').trim() || null));
    conAttesa(e.target.querySelector('[type=submit]'), async () => {
      await leggiRemoto();
      toast('Collegamento riuscito ✓');
      await carica();
      vistaImpostazioni();
    });
  };
  const esci = $('#esci');
  if (esci) esci.onclick = () => { ls('token', null); toast('Token rimosso'); vistaImpostazioni(); };

  const cat = $('#cat');
  if (cat) cat.onsubmit = e => {
    e.preventDefault();
    const lista = [...new Set(righe(new FormData(e.target).get('categorie')))];
    conAttesa(e.target.querySelector('[type=submit]'), async () => {
      await salva(d => { d.categorie = lista; }, 'Categorie aggiornate');
      toast('Categorie salvate ✓');
    });
  };

}

function vistaNonTrovata() {
  app.innerHTML = `<header class="top"><a class="icon-btn" href="#/">←</a><h1>Non trovata</h1></header>
    <p class="vuoto">Questa ricetta non c'è più.</p>`;
}

/* ================= Avvio ================= */

function instrada() {
  const [, rotta = '', id] = location.hash.split('/');
  window.scrollTo(0, 0);
  if (rotta === 'r') return vistaRicetta(id);
  if (rotta === 'modifica' || rotta === 'variante') return vistaModulo(rotta, id);
  if (rotta === 'nuova') return vistaModulo('nuova');
  if (rotta === 'aggiungi') return vistaAggiungi();
  if (rotta === 'impostazioni') return vistaImpostazioni();
  vistaLista();
}

(async function avvio() {
  // Arrivo da "Condividi" (Android): salvo i dati e apro il modulo di nuova ricetta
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
