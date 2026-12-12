# Kommando – Command Palette

Ctrl+K per Nextcloud: cerca e agisci su file, persone, Talk, Calendario, Deck, Note e attività dalla tastiera.

![Kommando in azione](docs/kommando-demo.gif)

## Cosa fa

Premi **Ctrl+K** (⌘K su Mac) in qualsiasi pagina di Nextcloud. Digiti cosa vuoi e lo esegui con Invio:

- **File** – cerca, apri, apri la cartella, condividi con persone/gruppi/link, copia il link, crea cartelle e documenti, sposta, rinomina, preferiti, tag.
- **Persone** – cerca colleghi, vedi lo stato, scrivi in Talk, chiama, invia una mail, condividi un file.
- **Talk** – apri una conversazione, invia un messaggio (con anteprima), avvia una chiamata, crea un gruppo, condividi un file.
- **Calendario** – “riunione con Anna domani alle 10 per 1 ora in sala Blu”: verifica la disponibilità, crea l'evento e invita.
- **Attività, Deck, Note** – “compito: chiamare Bianchi venerdì !alta”, “card: offerta Bianchi in Vendite/Da fare”, “nota: idee riunione …”.
- **Stato** – “in riunione per 1 ora”, “non disturbare fino alle 14:00”.
- **Navigazione e impostazioni** – apri qualsiasi app o pagina di impostazioni.
- **Utility** – calcolatrice, conversioni, copia negli appunti.
- **Admin** – crea/disabilita utenti, aggiungi ai gruppi, abilita app, apri i log, sempre con doppia conferma.

## Installazione

Copia la cartella dell'app in `custom_apps/kommando` e abilitala:

```bash
cd /var/www/html/custom_apps
tar xzf kommando-0.2.0.tar.gz
chown -R www-data:www-data kommando
php occ app:enable kommando
```

Requisiti: Nextcloud 31–35, PHP 8.1+.

## Sviluppo

```bash
npm install
npm run build      # js/kommando-boot.js + js/kommando-palette.js
npm test           # test del parser
bin/pack.sh        # dist/kommando-<versione>.tar.gz
bin/deploy.sh root@host
```

Il boot script pesa ~1,7 KB gzip e viene caricato su ogni pagina da utente autenticato; la palette (~57 KB gzip) viene caricata solo al primo Ctrl+K e poi resta in cache.

## Sicurezza

- Solo API ufficiali di Nextcloud, con i permessi dell'utente autenticato.
- Le azioni distruttive o esterne mostrano un'anteprima e richiedono una seconda conferma.
- AI opzionale: se l'istanza offre un provider di text generation, il prefisso `!` propone un comando; niente viene eseguito senza conferma.
- Nessun dato lascia il server. Vedi `docs/API.md`.

## Licenza

AGPL-3.0-or-later.
