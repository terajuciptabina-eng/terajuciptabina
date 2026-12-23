import { handleContractorMarket } from "./contractor-market.js";
import { handleContractorRateMarket } from "./contractor-rate-market.js";
import { handleAdmin } from "./admin.js";
import { handleCalculationRules } from "./calculation-rules.js";
import { handleFloorPlanAI } from "./floor-plan-ai.js";
import { handlePayment } from "./payment.js";
import { handleSubscription } from "./subscription.js";
import { handleClassManagement } from "./class-management.js";
import { handleRates } from "./rates.js";
import { handleProjectControl } from "./project-control.js";
import { handleQuotations } from "./quotations.js";
const ALLOWED_ORIGINS = new Set([
  "https://terajuworks.hellogomogie.com",
  "https://works.hellogomogie.com",
  "https://terajuciptabina-eng.github.io",
  "https://terajuciptabina.hellogomogie.com"
]);

const DIAL_CODES = { MY: "60", SG: "65", ID: "62", TH: "66", PH: "63", VN: "84", BN: "673" };

function responseJson(value, status, headers) {
  const output = new Headers(headers || {});
  output.set("Content-Type", "application/json; charset=utf-8");
  output.set("Cache-Control", "no-store");
  output.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(value), { status: status || 200, headers: output });
}

function corsHeaders(origin) {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Admin-Username,X-Admin-Password,X-Admin-Key",
    "Access-Control-Allow-Credentials": "true",
    "Vary": "Origin"
  });
  if (ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function validRole(role) {
  return role === "homeowner" || role === "contractor";
}

function idKey(role) {
  return role === "homeowner" ? "homeownerId" : "contractorId";
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || "").trim());
}

function normalizePhoneForCountry(value, country) {
  const code = String(country || "").trim().toUpperCase();
  const dial = DIAL_CODES[code];
  const raw = String(value || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (!dial || !digits) return "";
  if (raw.startsWith("+")) return "+" + digits;
  if (digits.startsWith(dial)) return "+" + digits;
  return "+" + dial + digits.replace(/^0+/, "");
}

function validPhone(value, country) {
  const code = String(country || "").trim().toUpperCase();
  const dial = DIAL_CODES[code];
  const normalized = normalizePhoneForCountry(value, code);
  if (!dial || !normalized.startsWith("+" + dial)) return false;
  const national = normalized.slice(dial.length + 1);
  if (!/^\d{7,12}$/.test(national) || /^(\d)\1+$/.test(national)) return false;
  if (code === "MY" && national === "123456789") return false;
  return true;
}

function splitRecord(record) {
  const serialized = JSON.stringify(record, null, 2) + "\n";
  const chars = Array.from(serialized);
  const chunks = [];
  for (let offset = 0; offset < chars.length; offset += 120000) {
    chunks.push(chars.slice(offset, offset + 120000).join(""));
  }
  return chunks.length ? chunks : [""];
}

async function getAccount(env, id, role) {
  return env.DB.prepare(
    "SELECT id, legacy_account_id, role, full_name, email, phone, country, profile_json, legacy_status, created_at, updated_at FROM tw_accounts WHERE (id = ? OR legacy_account_id = ?) AND role = ? LIMIT 1"
  ).bind(id, id, role).first();
}

async function loadAccountRecord(env, account) {
  const result = await env.DB.prepare(
    "SELECT chunk_index, chunk_count, payload FROM tw_legacy_record_chunks WHERE account_id = ? ORDER BY chunk_index"
  ).bind(account.id).all();
  const rows = result?.results || [];
  if (!rows.length) return null;
  const expected = Number(rows[0].chunk_count);
  if (!Number.isInteger(expected) || expected < 1 || rows.length !== expected ||
      rows.some((row, index) => Number(row.chunk_index) !== index || Number(row.chunk_count) !== expected)) {
    throw new Error("Account record chunks are incomplete.");
  }
  const serialized = rows.map(row => row.payload).join("");
  let record;
  try { record = JSON.parse(serialized); }
  catch { throw new Error("Account record JSON is invalid."); }
  if (record.role !== account.role || String(record[idKey(account.role)] || "").toUpperCase() !== String(account.legacy_account_id || account.id).toUpperCase()) {
    throw new Error("Account record identity does not match the authenticated account.");
  }
  return record;
}

async function saveAccountRecord(env, account, record) {
  const chunks = splitRecord(record);
  const statements = [
    env.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id = ?").bind(account.id),
    ...chunks.map((payload, index) =>
      env.DB.prepare("INSERT INTO tw_legacy_record_chunks(account_id, chunk_index, chunk_count, payload) VALUES(?,?,?,?)")
        .bind(account.id, index, chunks.length, payload)
    ),
    env.DB.prepare("UPDATE tw_accounts SET profile_json = ?, country = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(JSON.stringify(record.profile || {}), String(record.country || account.country || "MY"), account.id)
  ];
  await env.DB.batch(statements);
}

async function handleAccountApi(request, env, cors) {
  if (!env.AUTH_PROXY_SECRET || request.headers.get("X-Teraju-Auth-Proxy-Secret") !== env.AUTH_PROXY_SECRET) {
    return responseJson({ message: "Authenticated gateway required." }, 401, cors);
  }

  const url = new URL(request.url);
  const proxyRole = String(request.headers.get("X-Teraju-Account-Role") || "").toLowerCase();
  const proxyId = String(request.headers.get("X-Teraju-Account-Id") || "").trim().toUpperCase();

  if (request.method === "GET") {
    const role = String(url.searchParams.get("role") || "").toLowerCase();
    const id = String(url.searchParams.get("id") || "").trim().toUpperCase();
    if (!validRole(role) || !id) return responseJson({ message: "Missing role or id." }, 400, cors);
    if (role !== proxyRole || id !== proxyId) return responseJson({ message: "Account ownership check failed." }, 403, cors);
    const account = await getAccount(env, id, role);
    if (!account) return responseJson({ message: "Account not found." }, 404, cors);
    let record;
    try { record = await loadAccountRecord(env, account); }
    catch (error) {
      console.error("D1 account record read failed", error instanceof Error ? error.message : String(error));
      return responseJson({ message: "Account record could not be verified." }, 409, cors);
    }
    if (!record && String(account.legacy_status || "") === "new") {
      const id = String(account.legacy_account_id || account.id).toUpperCase();
      record = {
        schemaVersion: 1,
        recordType: "user-account",
        storage: "cloudflare-d1",
        role,
        country: String(account.country || "MY").toUpperCase(),
        [idKey(role)]: id,
        profile: {
          name: String(account.full_name || "").trim(),
          email: String(account.email || "").trim().toLowerCase(),
          phone: String(account.phone || "").trim()
        },
        auth: { mode: "cloudflare-auth", passwordStored: false },
        state: "active",
        plannerRecords: { build: [], renovation: [] },
        createdAt: account.created_at || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      try { await saveAccountRecord(env, account, record); }
      catch (error) {
        console.error("D1 first-use account provisioning failed", error instanceof Error ? error.message : String(error));
        return responseJson({ message: "Account data is being prepared. Please try again shortly." }, 503, cors);
      }
    }
    if (!record) return responseJson({ message: "Account not found." }, 404, cors);
    if (!record.country) record.country = account.country || "MY";
    return responseJson(record, 200, cors);
  }

  if (request.method === "PATCH") {
    const body = await request.json().catch(() => ({}));
    const role = String(body.role || "").toLowerCase();
    const id = String(body.id || "").trim().toUpperCase();
    if (!validRole(role) || !id) return responseJson({ message: "Account role and ID are required." }, 400, cors);
    if (role !== proxyRole || id !== proxyId) return responseJson({ message: "Account ownership check failed." }, 403, cors);
    const account = await getAccount(env, id, role);
    if (!account) return responseJson({ message: "Account not found." }, 404, cors);
    let record;
    try { record = await loadAccountRecord(env, account); }
    catch (error) {
      console.error("D1 account record read failed", error instanceof Error ? error.message : String(error));
      return responseJson({ message: "Account record could not be verified." }, 409, cors);
    }
    if (!record) return responseJson({ message: "Account not found." }, 404, cors);
    const accountCountry = String(record.country || account.country || "MY").trim().toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(DIAL_CODES, accountCountry)) {
      return responseJson({ message: "Account country is not verified. Set the registered country in Admin before updating this profile." }, 409, cors);
    }
    const incoming = body.profile && typeof body.profile === "object" ? body.profile : {};
    const existingProfile = record.profile && typeof record.profile === "object" ? record.profile : {};
    const nextProfile = { ...existingProfile };
    const allowed = role === "homeowner"
      ? ["name", "email", "phone", "propertyAddress", "propertyType", "projectNotes"]
      : ["name", "email", "phone", "registrationNo", "address", "website", "logoDataUrl", "previewBrandingMode", "previewBrandingConfigured", "contractorProfileConfigured"];
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(incoming, key)) nextProfile[key] = incoming[key];
    }
    if (String(nextProfile.name || "").trim() === "") {
      return responseJson({ message: role === "homeowner" ? "Name is required." : "Company / contractor name is required." }, 400, cors);
    }
    if (nextProfile.email && !validEmail(nextProfile.email)) return responseJson({ message: "Please enter a valid email address." }, 400, cors);
    if (nextProfile.phone && !validPhone(nextProfile.phone, accountCountry)) return responseJson({ message: "Please enter a valid phone number for this account country." }, 400, cors);
    if (nextProfile.phone) nextProfile.phone = normalizePhoneForCountry(nextProfile.phone, accountCountry);
    if (String(nextProfile.logoDataUrl || "").length > 350000) return responseJson({ message: "Logo image is too large. Please use a smaller image." }, 413, cors);

    record.profile = nextProfile;
    record.updatedAt = new Date().toISOString();
    try { await saveAccountRecord(env, account, record); }
    catch (error) {
      console.error("D1 account record write failed", error instanceof Error ? error.message : String(error));
      return responseJson({ message: "Unable to save account profile." }, 502, cors);
    }
    return responseJson({ success: true, record }, 200, cors);
  }

  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "");
    if (action === "provision") {
      const role = String(body.role || "").toLowerCase();
      const id = String(body.id || "").trim().toUpperCase();
      const name = String(body.name || "").trim().slice(0, 160);
      const email = String(body.email || "").trim().toLowerCase();
      const country = String(body.country || "MY").trim().toUpperCase();
      const prefix = role === "homeowner" ? "HME-" : role === "contractor" ? "CTR-" : "";
      if (!prefix || !id.startsWith(prefix) || !/^(HME|CTR)-[A-Z0-9-]{6,40}$/.test(id) ||
          !name || !validEmail(email) || !Object.prototype.hasOwnProperty.call(DIAL_CODES, country)) {
        return responseJson({ message: "Invalid account provisioning details." }, 400, cors);
      }
      const account = await getAccount(env, id, role);
      if (!account) return responseJson({ message: "Cloudflare account was not found for provisioning." }, 404, cors);
      if (String(account.email || "").toLowerCase() !== email) {
        return responseJson({ message: "Account email does not match the authenticated account." }, 409, cors);
      }
      let existing;
      try { existing = await loadAccountRecord(env, account); }
      catch (error) {
        console.error("D1 existing account record invalid", error instanceof Error ? error.message : String(error));
        return responseJson({ message: "Existing account record is invalid." }, 409, cors);
      }
      if (existing) {
        const storedEmail = String(existing.profile?.email || "").trim().toLowerCase();
        if (existing.role !== role || String(existing[idKey(role)] || "").toUpperCase() !== id || (storedEmail && storedEmail !== email)) {
          return responseJson({ message: "Account ID is already linked to a different account." }, 409, cors);
        }
        return responseJson({ success: true, id, existing: true }, 200, cors);
      }
      const now = new Date().toISOString();
      const record = {
        schemaVersion: 1,
        recordType: "user-account",
        storage: "cloudflare-d1",
        role,
        country,
        [idKey(role)]: id,
        profile: { name, email, phone: "" },
        auth: { mode: "cloudflare-auth", passwordStored: false },
        state: "active",
        plannerRecords: { build: [], renovation: [] },
        createdAt: now,
        updatedAt: now
      };
      try { await saveAccountRecord(env, account, record); }
      catch (error) {
        console.error("D1 account provision failed", error instanceof Error ? error.message : String(error));
        return responseJson({ message: "Unable to create account data record." }, 502, cors);
      }
      return responseJson({ success: true, id, existing: false }, 201, cors);
    }

    if (action === "delete") {
      const role = String(body.role || "").toLowerCase();
      const id = String(body.id || "").trim().toUpperCase();
      const prefix = role === "homeowner" ? "HME-" : role === "contractor" ? "CTR-" : "";
      if (!prefix || !id.startsWith(prefix) || !/^(HME|CTR)-[A-Z0-9-]{6,40}$/.test(id)) {
        return responseJson({ message: "Valid account ID and matching role are required." }, 400, cors);
      }
      const account = await getAccount(env, id, role);
      if (!account) return responseJson({ message: "Account does not exist in the production D1 database; no deletion was reported." }, 404, cors);
      const dataAccountId = account.id;
      try {
        await env.DB.batch([
          env.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id = ?").bind(dataAccountId),
          env.DB.prepare("DELETE FROM tw_app_records WHERE owner_account_id = ? OR owner_legacy_id = ?").bind(dataAccountId, id)
        ]);
      } catch (error) {
        console.error("D1 account data deletion failed", error instanceof Error ? error.message : String(error));
        return responseJson({ message: "Unable to delete account application data." }, 502, cors);
      }
      const [chunks, appRecords] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS n FROM tw_legacy_record_chunks WHERE account_id = ?").bind(dataAccountId).first(),
        env.DB.prepare("SELECT COUNT(*) AS n FROM tw_app_records WHERE owner_account_id = ? OR owner_legacy_id = ?").bind(dataAccountId, id).first()
      ]);
      if (Number(chunks?.n) || Number(appRecords?.n)) {
        return responseJson({ message: "Account application data remains in D1 after deletion." }, 500, cors);
      }
      return responseJson({ success: true, id, role, storageDeleted: true, permanentlyAbsent: true, verified: true }, 200, cors);
    }
    return responseJson({ message: "Unsupported account action." }, 400, cors);
  }

  return responseJson({ message: "Method not allowed." }, 405, cors);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (url.pathname === "/health" && request.method === "GET") {
      try {
        if (!env.DB || !env.TERAJU_FILES || !env.AUTH || typeof env.AUTH.fetch !== "function") {
          throw new Error("Required Cloudflare bindings are unavailable.");
        }
        const db = await env.DB.prepare("SELECT 1 AS ok").first();
        if (Number(db?.ok) !== 1) throw new Error("D1 health query failed.");
        await env.TERAJU_FILES.list({ limit: 1 });
        return responseJson({
          ok: true,
          service: "terajuworks-api",
          dependencies: { d1: "connected", r2: "connected", auth_worker: "bound" }
        }, 200, cors);
      } catch (error) {
        console.error("TerajuWorks API health check failed", error instanceof Error ? error.message : String(error));
        return responseJson({ ok: false, service: "terajuworks-api", error: "Cloudflare dependency check failed." }, 503, cors);
      }
    }

    if (url.pathname === "/api/auth") return handleAccountApi(request, env, cors);
    if (url.pathname === "/api/quotations") return handleQuotations(request, env, cors);
    if (url.pathname === "/api/project-control") return handleProjectControl(request, env, cors);
    if (url.pathname === "/api/rates") return handleRates(request, env, cors);
    if (url.pathname === "/api/class-management") return handleClassManagement(request, env, cors);
    if (url.pathname === "/api/payment") return handlePayment(request, env, cors);
    if (url.pathname === "/api/subscription" || url.pathname === "/api/subscription-callback") return handleSubscription(request, env, cors);
    if (url.pathname === "/api/floor-plan-ai") return handleFloorPlanAI(request, env, cors);
    if (url.pathname === "/api/calculation-rules") return handleCalculationRules(request, env, cors);
    if (url.pathname === "/api/admin") return handleAdmin(request, env, cors);
    if (url.pathname === "/api/contractor-rate-market") return handleContractorRateMarket(request, env, cors);
    if (url.pathname === "/api/contractor-market") return handleContractorMarket(request, env, cors);
    if (url.pathname === "/api/create-payment") { url.searchParams.set("route","create"); return handlePayment(new Request(url,request),env,cors); }
    if (url.pathname === "/api/verify-payment") { url.searchParams.set("route","verify"); return handlePayment(new Request(url,request),env,cors); }
    if (url.pathname === "/api/payment-callback") { url.searchParams.set("route","callback"); return handlePayment(new Request(url,request),env,cors); }
    if (url.pathname === "/api/class-slots") { url.searchParams.set("resource","slots"); return handleClassManagement(new Request(url,request),env,cors); }
    if (url.pathname === "/api/class-registration") { url.searchParams.set("resource","registration"); return handleClassManagement(new Request(url,request),env,cors); }
    if (url.pathname === "/api/class-payment") { url.searchParams.set("resource","payment"); return handleClassManagement(new Request(url,request),env,cors); }
    if (url.pathname === "/api/class-payment-callback") { url.searchParams.set("resource","payment"); url.searchParams.set("operation","callback"); return handleClassManagement(new Request(url,request),env,cors); }
    return responseJson({ error: "Route not found." }, 404, cors);
  }
};
