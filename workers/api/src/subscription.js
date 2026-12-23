import { createHash } from "node:crypto";
const PRICE_SEN = 990;
const json = (value, status = 200, cors = {}) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors }
});
const safe = (v, max = 180) => String(v || "").trim().slice(0, max);
const modeOf = env => String(env.TOYYIBPAY_MODE || "sandbox").trim().toLowerCase() === "live" ? "live" : "sandbox";
function gateway(env, forcedMode) {
  const mode = forcedMode || modeOf(env);
  const secret = mode === "sandbox" ? env.TOYYIBPAY_SANDBOX_SECRET_KEY : env.TOYYIBPAY_DETAIL_LIVE_SECRET_KEY;
  const category = mode === "sandbox" ? env.TOYYIBPAY_SANDBOX_CATEGORY_CODE : env.TOYYIBPAY_DETAIL_LIVE_CATEGORY_CODE;
  const base = mode === "sandbox"
    ? String(env.TOYYIBPAY_SANDBOX_BASE_URL || "https://dev.toyyibpay.com").replace(/\/$/, "")
    : "https://toyyibpay.com";
  return { mode, secret: safe(secret, 500), category: safe(category, 120), base };
}
async function selectedPaymentMode(env) {
  try {
    const row = await env.DB.prepare("SELECT mode FROM tw_payment_gateway_settings WHERE setting_key='detail_estimate' LIMIT 1").first();
    return row?.mode === "live" ? "live" : "sandbox";
  } catch { return "sandbox"; }
}
async function createBill(env, account, orderId, plannerType) {
  const g = gateway(env, await selectedPaymentMode(env));
  if (!g.secret || !g.category) throw new Error(g.mode === "sandbox" ? "ToyyibPay Sandbox credentials are not configured." : "ToyyibPay Live credentials are not configured.");
  const returnPage = plannerType === "renovation" ? "renovationplanner-v2.html" : "buildplanner-v2.html";
  const form = new URLSearchParams({
    userSecretKey: g.secret,
    categoryCode: g.category,
    billName: "Detail Cost Estimate",
    billDescription: "TERAJUWORKS Detail Cost Estimate subscription 30 days",
    billPriceSetting: "1",
    billPayorInfo: "0",
    billAmount: String(PRICE_SEN),
    billReturnUrl: "https://terajuworks.hellogomogie.com/" + returnPage + "?subscription_payment=1",
    billCallbackUrl: "https://api.hellogomogie.com/api/subscription-callback",
    billExternalReferenceNo: orderId,
    billTo: safe(account.full_name, 160) || "TERAJUWORKS User",
    billEmail: safe(account.email, 180),
    billPhone: safe(account.phone, 30),
    billContentEmail: "0",
    billChargeToCustomer: "0",
    billExpiryDays: "1"
  });
  const response = await fetch(g.base + "/index.php/api/createBill", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString()
  });
  const result = await response.json().catch(() => null);
  const billCode = Array.isArray(result) ? safe(result[0]?.BillCode, 100) : "";
  if (!response.ok || !billCode) throw new Error("ToyyibPay could not create the Sandbox payment bill.");
  return { ...g, billCode, paymentUrl: g.base + "/" + encodeURIComponent(billCode) };
}
async function getAccount(env, id) {
  return env.DB.prepare("SELECT id, full_name, email, phone FROM tw_accounts WHERE id = ? LIMIT 1").bind(id).first();
}
async function statusFor(env, accountId) {
  const row = await env.DB.prepare(
    "SELECT starts_at, expires_at, CASE WHEN expires_at > CURRENT_TIMESTAMP THEN 1 ELSE 0 END AS is_active, MAX(0, CAST((julianday(expires_at) - julianday('now')) * 86400 AS INTEGER)) AS remaining_seconds FROM tw_detail_subscriptions WHERE account_id = ? ORDER BY expires_at DESC LIMIT 1"
  ).bind(accountId).first();
  if (!row) return { status: "never", active: false, startsAt: null, expiresAt: null, remainingSeconds: 0, canRenew: true };
  const expiresAtMs = Date.parse(String(row.expires_at).replace(" ", "T") + (String(row.expires_at).endsWith("Z") ? "" : "Z"));
  const remainingSeconds = Number.isFinite(Number(row.remaining_seconds))
    ? Math.max(0, Number(row.remaining_seconds))
    : Number.isFinite(expiresAtMs) ? Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000)) : 0;
  const active = row.is_active === 1 || row.is_active === true || (row.is_active == null && remainingSeconds > 0);
  return {
    status: active ? "active" : "expired",
    active,
    startsAt: row.starts_at || null,
    expiresAt: row.expires_at || null,
    remainingSeconds: active ? remainingSeconds : 0,
    canRenew: !active || remainingSeconds <= 5 * 86400
  };
}
async function verifyPayment(env, accountId, billCode, orderId) {
  const payment = await env.DB.prepare(
    "SELECT * FROM tw_detail_subscription_payments WHERE order_id = ? AND bill_code = ? AND account_id = ?"
  ).bind(orderId, billCode, accountId).first();
  if (!payment) return { paid: false, message: "Payment record was not found for this account." };
  if (payment.status === "paid") return { paid: true, subscription: await statusFor(env, accountId) };
  if (payment.status !== "pending") return { paid: false, message: "This payment is no longer pending." };
  const g = gateway(env, payment.gateway_mode);
  if (!g.secret || g.mode !== payment.gateway_mode) return { paid: false, message: "Payment verification mode does not match the payment record." };
  const form = new URLSearchParams({ userSecretKey: g.secret, billCode });
  const response = await fetch(g.base + "/index.php/api/getBillTransactions", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString()
  });
  const transactions = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(transactions)) return { paid: false, message: "ToyyibPay transaction verification is temporarily unavailable." };
  const success = transactions.find(tx => {
    const state = safe(tx.billpaymentStatus ?? tx.status ?? tx.status_id, 30).toLowerCase();
    const amount = Number(tx.billpaymentAmount ?? tx.amount ?? 0);
    return (state === "1" || state === "success" || state === "successful") && (amount === PRICE_SEN || amount === 9.9);
  });
  if (!success) return { paid: false, message: "Payment has not been confirmed by ToyyibPay." };
  const now = new Date().toISOString();
  const txRef = safe(success.billpaymentInvoiceNo ?? success.refno ?? success.transaction_id, 120);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO tw_detail_subscriptions(account_id, starts_at, expires_at, last_payment_order_id, updated_at) SELECT account_id, ?, datetime('now','+30 days'), order_id, CURRENT_TIMESTAMP FROM tw_detail_subscription_payments WHERE order_id = ? AND status = 'pending' ON CONFLICT(account_id) DO UPDATE SET starts_at = CASE WHEN tw_detail_subscriptions.expires_at > CURRENT_TIMESTAMP THEN tw_detail_subscriptions.starts_at ELSE excluded.starts_at END, expires_at = CASE WHEN tw_detail_subscriptions.expires_at > CURRENT_TIMESTAMP THEN datetime(tw_detail_subscriptions.expires_at, '+30 days') ELSE excluded.expires_at END, last_payment_order_id = excluded.last_payment_order_id, updated_at = CURRENT_TIMESTAMP").bind(now, orderId),
    env.DB.prepare("UPDATE tw_detail_subscription_payments SET status='paid', transaction_reference=?, paid_at=?, updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='pending'").bind(txRef || null, now, orderId)
  ]);
  return { paid: true, subscription: await statusFor(env, accountId) };
}
export async function handleSubscription(request, env, cors = {}) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (url.pathname.endsWith("/api/subscription-callback")) {
    if (request.method !== "POST") return json({ message: "Method not allowed." }, 405, cors);
    const body = await request.formData().catch(() => null);
    if (!body) return json({ message: "Invalid callback." }, 400, cors);
    const status = safe(body.get("status"), 20), orderId = safe(body.get("order_id"), 100);
    const refno = safe(body.get("refno"), 120), billCode = safe(body.get("billcode"), 100);
    const hash = safe(body.get("hash"), 128).toLowerCase();
    const payment = await env.DB.prepare("SELECT account_id, bill_code, gateway_mode FROM tw_detail_subscription_payments WHERE order_id = ? AND bill_code = ? LIMIT 1").bind(orderId, billCode).first();
    const secret = payment ? gateway(env, payment.gateway_mode).secret : "";
    if (!secret || !orderId || !billCode || !hash) return json({ message: "Invalid callback signature or payment reference." }, 400, cors);
    const expected = createHash("md5").update(secret + status + orderId + refno + "ok").digest("hex");
    if (hash !== expected) return json({ message: "Invalid callback signature." }, 400, cors);
    if (status === "1") {
      try {
        const result = await verifyPayment(env, payment.account_id, billCode, orderId);
        return json({ success: true, verified: result.paid === true }, 200, cors);
      } catch (error) {
        console.error("Detail subscription callback verification failed", error instanceof Error ? error.message : String(error));
        return json({ success: true, verified: false }, 200, cors);
      }
    }
    return json({ success: true, verified: false }, 200, cors);
  }
  if (!env.AUTH_PROXY_SECRET || request.headers.get("X-Teraju-Auth-Proxy-Secret") !== env.AUTH_PROXY_SECRET) {
    return json({ message: "Authenticated gateway required." }, 401, cors);
  }
  const accountId = safe(request.headers.get("X-Teraju-Account-Id"), 100).toUpperCase();
  const role = safe(request.headers.get("X-Teraju-Account-Role"), 20).toLowerCase();
  if (!accountId || !["homeowner", "contractor"].includes(role)) return json({ message: "Authenticated account context required." }, 401, cors);
  if (request.method === "GET") return json(await statusFor(env, accountId), 200, cors);
  if (request.method !== "POST") return json({ message: "Method not allowed." }, 405, cors);
  const body = await request.json().catch(() => ({}));
  if (body.action === "create") {
    const active = await statusFor(env, accountId);
    if (active.active && !active.canRenew) return json({ success: true, alreadyActive: true, subscription: active }, 200, cors);
    const account = await getAccount(env, accountId);
    if (!account) return json({ message: "Account not found." }, 404, cors);
    const orderId = "TWDE-" + crypto.randomUUID().replace(/-/g, "").toUpperCase();
    try {
      const plannerType = body.plannerType === "renovation" ? "renovation" : "build";
      const bill = await createBill(env, account, orderId, plannerType);
      await env.DB.prepare("INSERT INTO tw_detail_subscription_payments(order_id, account_id, bill_code, amount_sen, gateway_mode, status) VALUES(?,?,?,?,?,'pending')")
        .bind(orderId, accountId, bill.billCode, PRICE_SEN, bill.mode).run();
      return json({ success: true, orderId, billCode: bill.billCode, paymentUrl: bill.paymentUrl, amount: 9.90, currency: "MYR", mode: bill.mode }, 200, cors);
    } catch (error) {
      console.error("Detail subscription bill creation failed", error instanceof Error ? error.message : String(error));
      return json({ message: error instanceof Error ? error.message : "Unable to create payment bill." }, 503, cors);
    }
  }
  if (body.action === "verify") {
    const billCode = safe(body.billCode, 100), orderId = safe(body.orderId, 100);
    if (!billCode || !orderId) return json({ paid: false, message: "Payment reference is missing." }, 400, cors);
    try {
      const result = await verifyPayment(env, accountId, billCode, orderId);
      return json(result, 200, cors);
    } catch (error) {
      console.error("Detail subscription verification failed", error instanceof Error ? error.message : String(error));
      return json({ paid: false, message: "Unable to verify payment right now." }, 503, cors);
    }
  }
  return json({ message: "Unsupported subscription action." }, 400, cors);
}
