# Calabria for Kids

Sito statico con episodi, personaggi, tavola interattiva da colorare e quattro album PDF. `public/index.html` e il contenuto pubblicato da GitHub Pages.

## Pubblicazione su GitHub Pages

1. Crea un repository GitHub per il sito e carica il contenuto di questa cartella.
2. In **Settings → Pages**, imposta **Source** su **GitHub Actions**.
3. Fai push sul repository. Il workflow `.github/workflows/pages.yml` pubblica solo `public/`, quindi i file del Worker e i PDF locali non entrano nell’artefatto Pages.

GitHub Pages assegna l’URL del sito dopo il primo deploy. Copialo nel campo `SITE_URL` di `payments-worker/wrangler.jsonc` prima di distribuire il Worker.

## Pagamenti e download

Il checkout della pagina resta disattivato finché `PAYMENT_API_BASE` in `public/index.html` non contiene l’URL del Worker distribuito. PayPal parte in sandbox. Il Worker usa il prezzo del catalogo lato server, verifica la cattura PayPal, genera un codice monouso e serve il PDF dal bucket R2 privato.

Per configurare Cloudflare, database D1, bucket R2, credenziali PayPal sandbox e caricamento dei PDF, segui [payments-worker/README.md](payments-worker/README.md). I PDF in `private-pdfs/` sono esclusi da Git e vanno caricati nel bucket R2, mai nel repository pubblico.

## Contenuti

- Episodi video collegati al canale YouTube Calabria for Kids.
- Personaggi e illustrazioni incorporate nella pagina.
- Tavola di Brunello da colorare direttamente nel browser.
- Album associati a Pizzo, Sila, Tropea e Vibo Valentia.

I PDF restano in R2; il browser li riceve solo dopo la verifica del codice lato Worker.
