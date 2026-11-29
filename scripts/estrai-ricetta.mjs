// Estrae i dati di una ricetta dall'HTML di una pagina web.
// La maggior parte dei siti di ricette include i dati strutturati schema.org/Recipe (JSON-LD).

const ENTITA = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', hellip: '…', ndash: '–', mdash: '—',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', frac12: '½', frac14: '¼', frac34: '¾',
  agrave: 'à', aacute: 'á', egrave: 'è', eacute: 'é', igrave: 'ì', iacute: 'í', ograve: 'ò', oacute: 'ó',
  ugrave: 'ù', uacute: 'ú', Agrave: 'À', Egrave: 'È', Eacute: 'É', Igrave: 'Ì', Ograve: 'Ò', Ugrave: 'Ù',
  ccedil: 'ç', ntilde: 'ñ', uuml: 'ü', ouml: 'ö', auml: 'ä',
};

export function decodificaEntita(s) {
  return String(s ?? '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITA[e] ?? m;
  });
}

const pulisci = v => decodificaEntita(String(v ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function trovaRecipe(n, prof = 0) {
  if (!n || typeof n !== 'object' || prof > 8) return null;
  if (Array.isArray(n)) {
    for (const x of n) { const f = trovaRecipe(x, prof + 1); if (f) return f; }
    return null;
  }
  if ([].concat(n['@type'] || []).some(t => String(t).toLowerCase() === 'recipe')) return n;
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    if (n[k]) { const f = trovaRecipe(n[k], prof + 1); if (f) return f; }
  }
  return null;
}

function passaggi(v) {
  if (!v) return [];
  if (typeof v === 'string') {
    return v.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').split('\n').map(pulisci).filter(Boolean);
  }
  if (Array.isArray(v)) return v.flatMap(passaggi);
  if (typeof v === 'object') {
    if (v.itemListElement) return [...(v.name ? [`${pulisci(v.name).toUpperCase()}:`] : []), ...passaggi(v.itemListElement)];
    return passaggi(v.text || v.name);
  }
  return [];
}

function primaImmagine(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return primaImmagine(v[0]);
  return v.url || v.contentUrl || '';
}

export function durata(iso) {
  const m = String(iso || '').match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/i);
  if (!m) return '';
  const min = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
  if (!min) return '';
  const h = Math.floor(min / 60), r = min % 60;
  return [h && `${h} h`, r && `${r} min`].filter(Boolean).join(' ');
}

const MAPPA_CATEGORIE = [
  [/antipast|aperitiv|stuzzich|finger/, 'Antipasti'],
  [/primi|primo|pasta|risott|zupp|minestr|gnocch/, 'Primi'],
  [/piatt[oi] unic/, 'Piatti unici'],
  [/second|carne|pesce/, 'Secondi'],
  [/contorn|verdur|insalat/, 'Contorni'],
  [/dolc|dessert|tort|biscott|pasticc|cake/, 'Dolci'],
  [/pane|lievitat|pizz|focacc/, 'Pane e lievitati'],
  [/sals|sugh|conserv|marmell|condiment/, 'Salse e conserve'],
  [/bevand|cocktail|drink|liquor/, 'Bevande'],
];

export function indovinaCategoria(testo, categorie) {
  const t = String(testo || '').toLowerCase();
  if (!t) return '';
  for (const [re, cat] of MAPPA_CATEGORIE) if (re.test(t) && categorie.includes(cat)) return cat;
  return categorie.find(c => t.includes(c.toLowerCase())) || '';
}

function meta(html, nome) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${nome}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  return tag ? decodificaEntita(tag.match(/content=["']([^"']*)["']/i)?.[1] || '').trim() : '';
}

function assoluto(u, base) {
  try { return u ? new URL(u, base).href : ''; } catch { return ''; }
}

/** Restituisce { titolo, immagine, ingredienti, procedimento, tempo, porzioni, categoriaSito } (campi mancanti = vuoti). */
export function estraiRicetta(html, urlPagina) {
  const out = {};
  for (const [, json] of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let dati;
    try { dati = JSON.parse(json.trim()); } catch {
      try { dati = JSON.parse(json.trim().replace(/[\u0000-\u001f]+/g, ' ')); } catch { continue; }
    }
    const r = trovaRecipe(dati);
    if (!r) continue;
    const resa = [].concat(r.recipeYield || []).map(pulisci).filter(Boolean);
    Object.assign(out, {
      titolo: pulisci(r.name),
      immagine: assoluto(primaImmagine(r.image), urlPagina),
      ingredienti: [].concat(r.recipeIngredient || r.ingredients || []).map(pulisci).filter(Boolean).join('\n'),
      procedimento: passaggi(r.recipeInstructions).join('\n'),
      tempo: durata(r.totalTime) || durata(r.cookTime) || durata(r.prepTime),
      porzioni: resa.sort((a, b) => b.length - a.length)[0] || '',
      categoriaSito: [].concat(r.recipeCategory || []).map(pulisci).join(', '),
    });
    break;
  }
  // Testo leggibile della pagina (serve all'AI quando il sito non ha i dati strutturati)
  const descrizione = meta(html, 'og:description') || meta(html, 'description');
  const corpo = decodificaEntita(html
    .replace(/<(script|style|noscript|svg|nav|header|footer|form|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|li|h\d|div|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  out.testoPagina = [descrizione, corpo].filter(Boolean).join('\n\n').slice(0, 30000);

  out.titolo ||= meta(html, 'og:title') || pulisci(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  out.immagine ||= assoluto(meta(html, 'og:image'), urlPagina);
  return out;
}

/** Titolo leggibile ricavato dall'indirizzo, es. ".../pasta-alla-norma/" → "Pasta alla norma". */
export function titoloDaUrl(u) {
  try {
    const url = new URL(u);
    const seg = url.pathname.split('/').filter(Boolean).pop() || '';
    const descrittivo = /[-_]/.test(seg);
    const t = decodeURIComponent(seg).replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').replace(/\b\d{3,}\b/g, '').trim();
    return descrittivo && t ? t.charAt(0).toUpperCase() + t.slice(1) : `Ricetta da ${url.hostname.replace(/^www\./, '')}`;
  } catch { return 'Ricetta da Telegram'; }
}

/** Normalizza un link per riconoscere i doppioni (toglie parametri di tracciamento, # e / finale). */
export function normalizzaUrl(u) {
  try {
    const url = new URL(u);
    url.hash = '';
    for (const k of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|igsh|si$|ref$|mibextid)/i.test(k)) url.searchParams.delete(k);
    }
    url.hostname = url.hostname.toLowerCase();
    return url.href.replace(/\/$/, '');
  } catch { return ''; }
}
