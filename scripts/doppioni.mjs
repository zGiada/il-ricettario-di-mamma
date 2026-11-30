// Riconosce le ricette probabilmente uguali (stesso piatto salvato due volte).
// Non cancella niente: segnala il possibile doppione e decide la persona dall'app.

const PAROLE_VUOTE = new Set(`
a ad al alla alle allo ai agli c che col con coi da dal dalla dalle dai dagli de del della delle dello dei degli di e ed
il i in la le lo gli l nel nella nelle nei negli o per su sul sulla sui tra fra un una uno senza come quella quello
ricetta ricette facile facilissima veloce velocissima semplice buonissima perfetta fatta casa mia nostra mamma nonna
bar originale classica tradizionale light minuto minuti ora ore
`.trim().split(/\s+/));

const UNITA = /^(\d+([.,/]\d+)?|g|gr|grammi|kg|ml|cl|dl|l|litri?|cucchiai(ni|no)?|cucchiaio|tazz[ae]|tazzin[ae]|bicchier[ei]|pizzico|q\.?b\.?|qb|n|nr|pz|pezzi|fett[ae]|spicchi[o]?|bustin[ae]|vasett[io]|confezion[ei]|mezzo|mezza|circa|piccol[aoie]|grand[ei]|medi[aoie])$/;

const normalizza = s => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');

/** Singolare grossolano: "mele" ~ "mela", "uova" ~ "uovo", "funghi" ~ "fungo". */
const radice = w => (w.length > 4 ? w.replace(/(hi|he|i|e|a|o)$/, '') : w);

function paroleTitolo(titolo) {
  return new Set(normalizza(titolo).split(/\s+/).filter(w => w.length > 2 && !PAROLE_VUOTE.has(w)).map(radice));
}

function paroleIngredienti(ingredienti) {
  const out = new Set();
  for (const riga of String(ingredienti || '').split('\n')) {
    const parole = normalizza(riga).split(/\s+/).filter(w => w && !UNITA.test(w) && !PAROLE_VUOTE.has(w) && w.length > 2);
    if (parole[0]) out.add(radice(parole[0])); // la prima parola utile è quasi sempre l'ingrediente
  }
  return out;
}

const intersezione = (a, b) => [...a].filter(x => b.has(x)).length;
const jaccard = (a, b) => (a.size && b.size ? intersezione(a, b) / (a.size + b.size - intersezione(a, b)) : 0);
const sovrapposizione = (a, b) => (a.size && b.size ? intersezione(a, b) / Math.min(a.size, b.size) : 0);

/** Punteggio 0..1 di quanto due ricette sembrano lo stesso piatto. */
export function somiglianza(r1, r2) {
  const t = sovrapposizione(paroleTitolo(r1.titolo), paroleTitolo(r2.titolo));
  const i1 = paroleIngredienti(r1.ingredienti);
  const i2 = paroleIngredienti(r2.ingredienti);
  const ing = jaccard(i1, i2);
  const conIngredienti = i1.size >= 3 && i2.size >= 3;
  if (!conIngredienti) return t >= 0.99 ? 0.8 : t * 0.6;   // senza ingredienti decide solo un titolo identico
  return t * 0.45 + ing * 0.55;
}

export const SOGLIA_DOPPIONE = 0.62;

/** La ricetta già presente più simile a `nuova`, se supera la soglia. */
export function cercaDoppione(nuova, esistenti) {
  let migliore = null;
  for (const r of esistenti) {
    if (r.id === nuova.id || (nuova.nonDoppioneDi || []).includes(r.id) || (r.nonDoppioneDi || []).includes(nuova.id)) continue;
    const p = somiglianza(nuova, r);
    if (p >= SOGLIA_DOPPIONE && (!migliore || p > migliore.punteggio)) migliore = { ricetta: r, punteggio: p };
  }
  return migliore;
}
