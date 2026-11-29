# Le ricette 🍲

App leggerissima per salvare e consultare le ricette di casa.
Gira gratis su **GitHub Pages**, salva i dati nella repo (`data/ricette.json`) e importa da sola le ricette mandate in un **gruppo Telegram**.

## Cosa fa

- Lista con ricerca (per nome, ingrediente, etichetta), filtri per **categoria** e **stato** (da catalogare, da provare, provata, preferita)
- Scheda ricetta: foto, ingredienti, procedimento, tempi, note, voto, link all'originale
- **Versione ideale ⭐** e **varianti** collegate a una ricetta base
- **Telegram → app**: ogni ora una GitHub Action legge i nuovi messaggi del gruppo. Con un link prova a estrarre titolo, foto, ingredienti e procedimento dal sito; con una foto la salva. Tutto arriva in "Da catalogare", dove basta un tocco per scegliere la categoria.
- **Condividi → Ricette** (Android): da Chrome o Telegram, "Condividi" → "Ricette" apre una nuova ricetta già compilata con il link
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

### 4. Sul telefono (Android)
Apri il sito con Chrome → menu ⋮ → **Installa app** (oppure *Aggiungi a schermata Home*).

## Come funziona

```
index.html, app.js, style.css    l'app (HTML/JS puro, nessuna dipendenza)
manifest.webmanifest, sw.js      installazione come app, condivisione, uso offline
data/ricette.json                tutte le ricette e le categorie
data/immagini/                   foto arrivate da Telegram
data/telegram-stato.json         fino a quale messaggio Telegram è già stato letto
scripts/                         importazione da Telegram (eseguita dalla Action)
.github/workflows/telegram.yml   Action oraria di importazione
```

- Ogni salvataggio dall'app è un commit su `data/ricette.json`: c'è lo storico completo di tutte le modifiche e si può sempre tornare indietro.
- L'app legge i dati direttamente dall'API di GitHub, quindi le modifiche si vedono subito, senza aspettare l'aggiornamento di Pages.
- Se l'app e l'importazione da Telegram salvano nello stesso momento, entrambe rileggono l'ultima versione e riprovano: non si perde nulla.

## Da sapere

- **Le ricette sono pubbliche**: con il piano gratuito la repo deve essere pubblica per usare Pages, quindi chiunque abbia il link può leggerle (ma non modificarle).
- **Telegram conserva i messaggi non letti dal bot per 24 ore**: l'Action gira ogni ora, quindi va bene. Se resta ferma per più di un giorno, i messaggi di quel periodo vanno girati di nuovo nel gruppo.
- **GitHub sospende le Action programmate dopo 60 giorni senza attività** nella repo. Se succede arriva un'email: basta riattivarle dal tab Actions.
- Alcuni siti (Instagram, Facebook, TikTok) non lasciano leggere la ricetta: in quel caso viene salvato il link con il testo del messaggio, e i dettagli si completano a mano.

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
