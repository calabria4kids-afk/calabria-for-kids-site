# Calabria for Kids payments

This Worker keeps payment confirmation and paid PDF delivery on the server. It creates a PayPal order with the album and price from the server catalog, verifies the captured order with PayPal, issues a one-use code, then streams the private PDF from R2 after atomically consuming that code.

## Initial state

- PayPal is configured for sandbox mode.
- `SITE_URL` and `database_id` in `wrangler.jsonc` are placeholders.
- `PAYMENT_API_BASE` in the page is empty, so checkout buttons stay disabled until deploy.
- Paid PDFs are not included in this repository. Upload them to the private R2 bucket.
- Never put PayPal credentials or paid PDFs in a public GitHub repository.

## Create Cloudflare resources

From PowerShell in `payments-worker`:

```powershell
npx wrangler login
npx wrangler d1 create calabria-for-kids-payments
npx wrangler r2 bucket create calabria-for-kids-private-albums
```

Copy the returned `database_id` into `wrangler.jsonc`. Set `SITE_URL` to the complete GitHub Pages page URL, including the `.html` page if it is not published as `index.html`.

Apply the orders table migration:

```powershell
npx wrangler d1 migrations apply calabria-for-kids-payments --remote
```

## PayPal credentials

Create a PayPal Developer REST app in sandbox mode, then set the credentials as Worker secrets. Wrangler prompts for each value in the terminal; do not put credentials in source files or chat:

```powershell
npx wrangler secret put PAYPAL_CLIENT_ID
npx wrangler secret put PAYPAL_CLIENT_SECRET
```

Use PayPal sandbox accounts for checkout. After a successful sandbox purchase, switch `PAYPAL_ENV` to `live` and replace both secrets with the live app credentials before accepting real payments.

## Private PDFs

The four source PDFs are in the sibling `private-pdfs` directory. From this `payments-worker` directory, upload them to these private R2 keys:

```powershell
npx wrangler r2 object put calabria-for-kids-private-albums/albums/pizzo.pdf --file "..\private-pdfs\pizzo.pdf" --content-type application/pdf --remote
npx wrangler r2 object put calabria-for-kids-private-albums/albums/sila.pdf --file "..\private-pdfs\sila.pdf" --content-type application/pdf --remote
npx wrangler r2 object put calabria-for-kids-private-albums/albums/tropea.pdf --file "..\private-pdfs\tropea.pdf" --content-type application/pdf --remote
npx wrangler r2 object put calabria-for-kids-private-albums/albums/vibo.pdf --file "..\private-pdfs\vibo.pdf" --content-type application/pdf --remote
```

The site package `.gitignore` keeps this directory out of GitHub. Do not enable public access for the bucket. The Worker is the only download path and checks the one-use code before returning a PDF.

## Deploy and connect the page

```powershell
npx wrangler deploy
```

Wrangler prints a `https://...workers.dev` URL. Set it in `PAYMENT_API_BASE` in `Calabria for Kids.html`, without `/api`:

```js
const PAYMENT_API_BASE = "https://calabria-for-kids-payments.<account>.workers.dev";
```

Publish the updated page to GitHub Pages. PayPal returns to the same URL configured in `SITE_URL`; the page sends the order ID to the Worker, which verifies the payment with PayPal before showing a code.

## Costs

This scaffold uses Workers, D1 and R2 without enabling a paid plan. Free plans have daily and monthly quotas; watch the Cloudflare Usage page and do not upgrade this project. PayPal payment processing fees are separate from Cloudflare costs.
