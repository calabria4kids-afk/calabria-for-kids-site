const CATALOG = Object.freeze({
  pizzo: { title: "Brunello, il gatto del castello", amountCents: 250, file: "albums/pizzo.pdf", downloadName: "La-Pietra-del-Castello.pdf" },
  sila: { title: "Cacio-caccia!", amountCents: 250, file: "albums/sila.pdf", downloadName: "Cacio-caccia.pdf" },
  tropea: { title: "Trecce a Tropea", amountCents: 250, file: "albums/tropea.pdf", downloadName: "Il-segreto-delle-cipolle.pdf" },
  vibo: { title: "Brunello, Nino e la lamina orfica", amountCents: 250, file: "albums/vibo.pdf", downloadName: "La-lamina-orfica.pdf" },
});

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function siteOrigin(env) {
  return new URL(env.SITE_URL).origin;
}

function headersFor(request, env, contentType = "application/json; charset=utf-8") {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });
  const origin = request.headers.get("Origin");
  if (origin && origin === siteOrigin(env)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Access-Control-Expose-Headers", "Content-Disposition");
  }
  return headers;
}

function json(request, env, value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: headersFor(request, env) });
}

function badRequest(request, env, message, status = 400) {
  return json(request, env, { ok: false, error: message }, status);
}

function euro(cents) {
  return `${(cents / 100).toFixed(2)}`;
}

function makeCode() {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const raw = Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
  return `CFK-${raw.match(/.{5}/g).join("-")}`;
}

function paypalBase(env) {
  if (env.PAYPAL_ENV === "sandbox") return "https://api-m.sandbox.paypal.com";
  if (env.PAYPAL_ENV === "live") return "https://api-m.paypal.com";
  throw new Error("PayPal environment is not configured.");
}

async function paypalToken(env) {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    throw new Error("PayPal API credentials are not configured.");
  }

  const response = await fetch(`${paypalBase(env)}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error("PayPal authentication failed.");
  return data.access_token;
}

async function paypalRequest(env, token, path, options = {}) {
  const response = await fetch(`${paypalBase(env)}${path}`, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.requestId ? { "PayPal-Request-Id": options.requestId } : {}),
      Prefer: "return=representation",
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`PayPal request failed (${response.status}).`);
  return data;
}

async function createOrder(request, env) {
  const body = await request.json().catch(() => null);
  const album = body && CATALOG[body.albumId];
  if (!album) return badRequest(request, env, "Album non valido.");

  const orderId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO orders (id, album_id, amount_cents, status) VALUES (?, ?, ?, 'pending')",
  ).bind(orderId, body.albumId, album.amountCents).run();

  try {
    const token = await paypalToken(env);
    const returnUrl = new URL(env.SITE_URL);
    returnUrl.searchParams.set("paypal", "return");
    returnUrl.searchParams.set("order", orderId);
    const cancelUrl = new URL(env.SITE_URL);
    cancelUrl.searchParams.set("paypal", "cancelled");

    const paypalOrder = await paypalRequest(env, token, "/v2/checkout/orders", {
      method: "POST",
      requestId: `cfk-create-${orderId}`,
      body: {
        intent: "CAPTURE",
        purchase_units: [{
          reference_id: orderId,
          custom_id: body.albumId,
          description: album.title,
          amount: { currency_code: "EUR", value: euro(album.amountCents) },
        }],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: "Calabria for Kids",
              locale: "it-IT",
              user_action: "PAY_NOW",
              shipping_preference: "NO_SHIPPING",
              return_url: returnUrl.toString(),
              cancel_url: cancelUrl.toString(),
            },
          },
        },
      },
    });

    const approve = (paypalOrder.links || []).find((link) => link.rel === "payer-action" || link.rel === "approve");
    if (!paypalOrder.id || !approve || !approve.href) throw new Error("PayPal did not return an approval URL.");
    await env.DB.prepare(
      "UPDATE orders SET paypal_order_id = ? WHERE id = ? AND status = 'pending'",
    ).bind(paypalOrder.id, orderId).run();
    return json(request, env, { ok: true, orderId, approveUrl: approve.href });
  } catch (error) {
    await env.DB.prepare(
      "UPDATE orders SET status = 'failed' WHERE id = ? AND status = 'pending'",
    ).bind(orderId).run();
    console.error("Could not create PayPal order.", error.message);
    return badRequest(request, env, "PayPal non è disponibile. Riprova tra poco.", 502);
  }
}

function validatePurchase(order, row) {
  if (!order || order.id !== row.paypal_order_id || !Array.isArray(order.purchase_units) || order.purchase_units.length !== 1) {
    return false;
  }
  const unit = order.purchase_units[0];
  return unit.reference_id === row.id
    && unit.custom_id === row.album_id
    && unit.amount?.currency_code === "EUR"
    && unit.amount?.value === euro(row.amount_cents);
}

async function captureOrder(request, env, orderId) {
  const row = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first();
  if (!row || !row.paypal_order_id) return badRequest(request, env, "Ordine non trovato.", 404);
  if (row.status === "redeemed") return badRequest(request, env, "Questo codice e gia stato utilizzato.", 410);
  if (row.status === "paid") {
    return json(request, env, { ok: true, code: row.code, title: CATALOG[row.album_id].title });
  }
  if (row.status !== "pending") return badRequest(request, env, "Questo ordine non è più attivo.", 409);

  try {
    const token = await paypalToken(env);
    let order = await paypalRequest(env, token, `/v2/checkout/orders/${encodeURIComponent(row.paypal_order_id)}`);
    if (!validatePurchase(order, row)) return badRequest(request, env, "I dettagli dell'ordine non corrispondono.", 409);

    if (order.status === "APPROVED") {
      try {
        order = await paypalRequest(env, token, `/v2/checkout/orders/${encodeURIComponent(row.paypal_order_id)}/capture`, {
          method: "POST",
          requestId: `cfk-capture-${orderId}`,
          body: {},
        });
      } catch (captureError) {
        order = await paypalRequest(env, token, `/v2/checkout/orders/${encodeURIComponent(row.paypal_order_id)}`);
        if (order.status !== "COMPLETED") throw captureError;
      }
    }

    if (order.status !== "COMPLETED" || !validatePurchase(order, row)) {
      return badRequest(request, env, "PayPal non conferma ancora il pagamento.", 409);
    }
    const capture = order.purchase_units[0].payments?.captures?.find((item) => item.status === "COMPLETED");
    if (!capture || capture.amount?.currency_code !== "EUR" || capture.amount?.value !== euro(row.amount_cents)) {
      return badRequest(request, env, "Importo o stato del pagamento non valido.", 409);
    }

    const code = makeCode();
    const updated = await env.DB.prepare(
      "UPDATE orders SET status = 'paid', capture_id = ?, code = ?, paid_at = unixepoch() WHERE id = ? AND status = 'pending' RETURNING code",
    ).bind(capture.id, code, orderId).first();
    if (updated?.code) return json(request, env, { ok: true, code: updated.code, title: CATALOG[row.album_id].title });

    const latest = await env.DB.prepare("SELECT status, code FROM orders WHERE id = ?").bind(orderId).first();
    if (latest && latest.status === "paid" && latest.code) {
      return json(request, env, { ok: true, code: latest.code, title: CATALOG[row.album_id].title });
    }
    return badRequest(request, env, "Non è stato possibile registrare il pagamento.", 409);
  } catch (error) {
    console.error("Could not verify or capture PayPal order.", error.message);
    return badRequest(request, env, "Non riesco a verificare il pagamento. Riprova tra poco.", 502);
  }
}

async function redeemCode(request, env) {
  const body = await request.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!/^CFK-(?:[2-9A-HJ-NP-Z]{5}-){3}[2-9A-HJ-NP-Z]{5}$/.test(code)) {
    return badRequest(request, env, "Codice non valido.");
  }

  const row = await env.DB.prepare(
    "SELECT id, album_id FROM orders WHERE code = ? AND status = 'paid' AND redeemed_at IS NULL",
  ).bind(code).first();
  if (!row) return badRequest(request, env, "Codice non valido o già utilizzato.", 410);

  const album = CATALOG[row.album_id];
  const file = await env.ALBUMS.get(album.file);
  if (!file) return badRequest(request, env, "PDF non ancora disponibile. Riprova più tardi.", 503);

  const consumed = await env.DB.prepare(
    "UPDATE orders SET status = 'redeemed', redeemed_at = unixepoch() WHERE id = ? AND status = 'paid' AND redeemed_at IS NULL RETURNING id",
  ).bind(row.id).first();
  if (!consumed) return badRequest(request, env, "Codice non valido o già utilizzato.", 410);

  const headers = headersFor(request, env, "application/pdf");
  headers.set("Content-Disposition", `attachment; filename=\"${album.downloadName}\"`);
  headers.set("Content-Length", String(file.size));
  return new Response(file.body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (origin && origin !== siteOrigin(env)) return badRequest(request, env, "Origine non autorizzata.", 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: headersFor(request, env) });
    if (url.pathname === "/api/health" && request.method === "GET") return json(request, env, { ok: true });
    if (url.pathname === "/api/orders" && request.method === "POST") return createOrder(request, env);

    const capture = url.pathname.match(/^\/api\/orders\/([0-9a-f-]{36})\/capture$/i);
    if (capture && request.method === "POST") return captureOrder(request, env, capture[1]);
    if (url.pathname === "/api/redeem" && request.method === "POST") return redeemCode(request, env);
    return badRequest(request, env, "Endpoint non trovato.", 404);
  },
};
