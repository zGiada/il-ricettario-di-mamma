# Le ricette 🍲

App leggerissima per salvare e consultare le ricette di casa.
Gira gratis su **GitHub Pages**, salva i dati nella repo (`data/ricette.json`) e importa da sola le ricette mandate in un **gruppo Telegram**.

## Cosa fa

- Lista con ricerca (per nome, ingrediente, etichetta), filtri per **categoria** e **stato** (da catalogare, da provare, provata, preferita)
- Scheda ricetta: foto, ingredienti, procedimento, tempi, note, voto, link all'originale
- **Versione ideale ⭐** e **varianti** collegate a una ricetta base
- **Telegram → app**: ogni ora una GitHub Action legge i nuovi messaggi del gruppo, e il pulsante **⬇ Telegram** in alto lo fa subito. Con un link estrae titolo, foto, ingredienti e procedimento dal sito; con uno **screenshot** lo trascrive in una ricetta vera (con Gemini, vedi sotto). Tutto arriva in "Da catalogare", con la categoria già suggerita.
- **Più screenshot per ricetta**: gli screenshot mandati di fila vengono letti insieme. Per separare con sicurezza due ricette, dopo gli screenshot di una basta scrivere nel gruppo **fine** (oppure `/fine`, `---` o ✅)
- **Doppioni**: stesso screenshot o stesso link vengono saltati; le ricette molto simili a una esistente vengono segnalate con "Forse ce l'hai già"
- **+ Aggiungi**: incolli il link di una ricetta e viene letta e aggiunta in automatico (circa un minuto), oppure la scrivi a mano
- **Condividi → Ricette** (Android): da Chrome o Telegram, "Condividi" → "Ricette" apre l'aggiunta da link già compilata
- Si installa sul telefono come un'app e si apre anche offline (in sola lettura)

## Configurazione (una volta sola, circa 15 minuti)

### 1. Repository e sito
1. Crea su GitHub una repository **pubblica**, ad esempio `il-ricettario-di-mamma`, e caricaci tutti i file di questa cartella (compresa la cartella nascosta `.github`).
2. **Settings → Pages** → Source: *Deploy from a branch* → Branch `main`, cartella `/ (root)` → Save.
3. Dopo un paio di minuti il sito è su <https://zgiada.github.io/il-ricettario-di-mamma/>.

### 2. Token per modificare dall'app
1. Avatar → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. *Repository access*: **Only select repositories** → la repo delle ricette.
3. *Permissions → Repository permissions*:
   - **Contents: Read and write** (necessario)
   - **Actions: Read and write** (facoltativo, serve per il pulsante "Importa ora da Telegram")
4. Scegli la scadenza più lunga disponibile e **segnati la data**: quando scade, l'app avvisa che il token non è valido e basta crearne uno nuovo.
5. Sul telefono di tua mamma apri il sito → ⚙ **Impostazioni** → incolla il token → *Salva e prova*.

Il token resta salvato **solo su quel telefono**, mai nella repo. Non metterlo mai in un file.

### 3. Bot Telegram
1. Su Telegram scrivi a **@BotFather** → `/newbot` → scegli nome e username → copia il **token del bot**.
2. Sempre a @BotFather: `/setprivacy` → scegli il bot → **Disable** (così legge tutti i messaggi del gruppo, non solo i comandi).
3. Aggiungi il bot al gruppo delle ricette. Se era già nel gruppo prima del passo 2, toglilo e rimettilo.
4. Nella repo: **Settings → Secrets and variables → Actions → New repository secret**
   - `TELEGRAM_BOT_TOKEN` = il token del bot
   - `TELEGRAM_CHAT_ID` (facoltativo) = l'id del gruppo, se vuoi che legga solo da lì
5. Tab **Actions** → abilita i workflow se richiesto → *Importa da Telegram* → **Run workflow** per provarlo subito.

### 4. Trascrizione degli screenshot con Gemini (facoltativa, gratuita)
1. Vai su <https://aistudio.google.com/apikey> con un account Google → **Create API key** → copia la chiave.
2. Nella repo: **Settings → Secrets and variables → Actions → New repository secret** → Name `GEMINI_API_KEY`, Secret = la chiave.
3. Fatto. Da ora gli screenshot (anche più di uno insieme) e i link senza dati strutturati, come i post Instagram, vengono trascritti in titolo, ingredienti, procedimento e categoria. Le ricette trascritte hanno una nota "✨ Trascritta in automatico" per ricordare di controllarle.

Senza la chiave tutto funziona lo stesso, ma gli screenshot vengono salvati come foto.

Il modello usato è `gemini-flash-latest`. Per cambiarlo crea una *variable* (non un secret) `GEMINI_MODEL` nella stessa pagina. Con il piano gratuito Google può usare i contenuti inviati per migliorare i suoi servizi: per delle ricette di solito non è un problema.

### 5. Sul telefono (Android)
Apri il sito con Chrome → menu ⋮ → **Installa app** (oppure *Aggiungi a schermata Home*).

## Come funziona

```
index.html, app.js, style.css    l'app (HTML/JS puro, nessuna dipendenza)
manifest.webmanifest, sw.js      installazione come app, condivisione, uso offline
data/ricette.json                tutte le ricette e le categorie
data/immagini/                   foto arrivate da Telegram
data/telegram-stato.json         fino a quale messaggio Telegram è già stato letto
scripts/                         importazione da Telegram e da link, trascrizione con Gemini
.github/workflows/telegram.yml   Action di importazione (ogni ora e su richiesta dall'app)
```

- Ogni salvataggio dall'app è un commit su `data/ricette.json`: c'è lo storico completo di tutte le modifiche e si può sempre tornare indietro.
- L'app legge i dati direttamente dall'API di GitHub, quindi le modifiche si vedono subito, senza aspettare l'aggiornamento di Pages.
- Se l'app e l'importazione da Telegram salvano nello stesso momento, entrambe rileggono l'ultima versione e riprovano: non si perde nulla.

## Da sapere

- **Le ricette sono pubbliche**: con il piano gratuito la repo deve essere pubblica per usare Pages, quindi chiunque abbia il link può leggerle (ma non modificarle).
- **Telegram conserva i messaggi non letti dal bot per 24 ore**: l'Action gira ogni ora, quindi va bene. Se resta ferma per più di un giorno, i messaggi di quel periodo vanno girati di nuovo nel gruppo.
- **GitHub sospende le Action programmate dopo 60 giorni senza attività** nella repo. Se succede arriva un'email: basta riattivarle dal tab Actions.
- Alcuni siti (Instagram, Facebook, TikTok) mostrano poco testo a chi non ha fatto l'accesso: con Gemini viene letto quello che c'è (spesso la didascalia del post), altrimenti resta il link con il testo del messaggio e i dettagli si completano a mano.
- I pulsanti "⬇ Telegram" e "Aggiungi dal link" richiedono che il token abbia anche il permesso **Actions: Read and write**.

## Struttura di una ricetta

```json
{
  "id": "mx1w…",
  "titolo": "Torta di mele",
  "categoria": "Dolci",
  "tag": ["merenda", "facile"],
  "fonte": "https://…",
  "immagine": "https://… oppure data/immagini/….jpg",
  "tempo": "1 h",
  "porzioni": "8 fette",
  "ingredienti": "una riga per ingrediente",
  "procedimento": "una riga per passaggio",
  "note": "",
  "stato": "da-catalogare | da-provare | provata | preferita",
  "voto": 0,
  "ideale": false,
  "baseId": null,
  "origine": "telegram | condivisione",
  "creata": "2026-11-29T15:00:00.000Z",
  "modificata": "…"
}
```
