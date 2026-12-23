import test from "node:test";
import assert from "node:assert/strict";
import worker from "../workers/api/src/index.js";

test("health verifies D1, R2 and auth service bindings", async () => {
  const env = {
    DB: { prepare: sql => ({ first: async () => ({ ok: sql === "SELECT 1 AS ok" ? 1 : 0 }) }) },
    TERAJU_FILES: { list: async () => ({ objects: [] }) },
    AUTH: { fetch: async () => new Response(null, { status: 401 }) }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/health"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.dependencies.d1, "connected");
  assert.equal(body.dependencies.r2, "connected");
  assert.equal(body.dependencies.auth_worker, "bound");
});

test("health fails closed when a required binding is missing", async () => {
  const response = await worker.fetch(new Request("https://api.example.workers.dev/health"), {
    DB: { prepare: () => ({ first: async () => ({ ok: 1 }) }) }
  });
  assert.equal(response.status, 503);
});

test("CORS preflight allows the TerajuWorks production origin", async () => {
  const response = await worker.fetch(new Request("https://api.example.workers.dev/health", {
    method: "OPTIONS",
    headers: { Origin: "https://terajuworks.hellogomogie.com" }
  }), {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://terajuworks.hellogomogie.com");
});

test("unknown routes return 404", async () => {
  const response = await worker.fetch(new Request("https://api.example.workers.dev/not-found"), {});
  assert.equal(response.status, 404);
});

test("account API rejects requests without the auth proxy secret", async () => {
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/auth?role=contractor&id=CTR-20260101-ABCD"), {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: { prepare: () => ({ first: async () => null, all: async () => ({ results: [] }) }) }
  });
  assert.equal(response.status, 401);
});

test("account API reads the authenticated account record from D1 chunks", async () => {
  const id = "CTR-20260101-ABCD";
  const record = { role: "contractor", contractorId: id, country: "MY", profile: { name: "Sample Contractor", email: "sample@example.com" } };
  const serialized = JSON.stringify(record);
  const account = { id, legacy_account_id: id, role: "contractor", country: "MY", email: "sample@example.com" };
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => sql.includes("FROM tw_accounts") && params[0] === id ? account : null,
          all: async () => ({ results: [{ chunk_index: 0, chunk_count: 1, payload: serialized }] })
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/auth?role=contractor&id=" + id, {
    headers: {
      "X-Teraju-Auth-Proxy-Secret": "proxy-secret",
      "X-Teraju-Account-Role": "contractor",
      "X-Teraju-Account-Id": id
    }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.contractorId, id);
  assert.equal(body.profile.name, "Sample Contractor");
});

test("account API blocks cross-account reads", async () => {
  const id = "CTR-20260101-ABCD";
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/auth?role=contractor&id=CTR-20260101-OTHER", {
    headers: {
      "X-Teraju-Auth-Proxy-Secret": "proxy-secret",
      "X-Teraju-Account-Role": "contractor",
      "X-Teraju-Account-Id": id
    }
  }), { AUTH_PROXY_SECRET: "proxy-secret", DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } });
  assert.equal(response.status, 403);
});

test("quotation API reads saved quotations from D1 account chunks", async () => {
  const id = "CTR-20260101-ABCD";
  const account = { id, legacy_account_id: id, role: "contractor", country: "MY", email: "sample@example.com" };
  const record = {
    role: "contractor",
    contractorId: id,
    country: "MY",
    profile: { name: "Sample Contractor", email: "sample@example.com" },
    plannerRecords: {
      build: [{
        quotationId: "QT-BLD-001",
        quotationNumber: "Q-001",
        estimateNumber: "EST-BLD-001-S",
        countryCode: "MY",
        currency: "MYR",
        currencySymbol: "RM",
        plannerState: { countryCode: "MY", projectCountry: { countryCode: "MY", currency: "MYR", symbol: "RM" } }
      }],
      renovation: []
    }
  };
  const serialized = JSON.stringify(record);
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => sql.includes("FROM tw_accounts") && params[0] === id ? account : null,
          all: async () => ({ results: [{ chunk_index: 0, chunk_count: 1, payload: serialized }] })
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/quotations?role=contractor&id=" + id + "&plannerType=build", {
    headers: {
      "X-Teraju-Auth-Proxy-Secret": "proxy-secret",
      "X-Teraju-Account-Role": "contractor",
      "X-Teraju-Account-Id": id
    }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.quotations.length, 1);
  assert.equal(body.quotations[0].quotationId, "QT-BLD-001");
  assert.equal(body.country, "MY");
});

test("project control API requires the authenticated contractor gateway", async () => {
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/project-control?role=contractor&id=CTR-20260101-ABCD&plannerType=build&quotationId=QT-1"), {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: { prepare: () => ({ first: async () => null, all: async () => ({ results: [] }) }) }
  });
  assert.equal(response.status, 401);
});

test("rates endpoint reads checksum-verified default rate JSON from D1", async () => {
  const payload = JSON.stringify({ schemaVersion: "1.0", currency: "MYR", rates: { test: 12.5 }, rateItems: {} });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const hash = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const env = {
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => sql.includes("FROM tw_app_records") && params[0] === "data/rates/default.json"
            ? { source_sha256: "source-sha", payload_sha256: hash, chunk_count: 1, migration_status: "verified" }
            : null,
          all: async () => ({ results: [{ chunk_index: 0, chunk_count: 1, payload }] })
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/rates"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.rateSet.currency, "MYR");
  assert.equal(body.rateSet.rates.test, 12.5);
  assert.equal(body.sha, "source-sha");
});

test("project control API returns a D1 not-found response for an unknown contractor", async () => {
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: {
      prepare: sql => ({
        bind: () => ({
          first: async () => null,
          all: async () => ({ results: [] })
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/project-control?role=contractor&id=CTR-00000000-TEST&plannerType=build&quotationId=QT-TEST", {
    headers: {
      "X-Teraju-Auth-Proxy-Secret": "proxy-secret",
      "X-Teraju-Account-Role": "contractor",
      "X-Teraju-Account-Id": "CTR-00000000-TEST"
    }
  }), env);
  assert.equal(response.status, 404);
});

test("legacy detailed-quotation payment alias is retired and cannot bypass payment", async () => {
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/create-payment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientOrderId: "ORDER-TEST-001" })
  }), {});
  assert.equal(response.status, 410);
  const body = await response.json();
  assert.match(body.message, /retired/i);
});

test("Detail Cost Estimate subscription endpoint rejects requests without the Auth Worker proxy", async () => {
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/subscription"), {
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) }
  });
  assert.equal(response.status, 401);
});

test("Detail Cost Estimate subscription reads the authenticated account entitlement from D1", async () => {
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: { prepare: sql => ({ bind: () => ({ first: async () => sql.includes("tw_detail_subscriptions")
      ? { starts_at: "2026-12-20T00:00:00.000Z", expires_at: "2027-01-19 00:00:00", last_payment_order_id: "TWDE-TEST" }
      : null }) }) }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/subscription", {
    headers: { "X-Teraju-Auth-Proxy-Secret": "proxy-secret", "X-Teraju-Account-Role": "homeowner", "X-Teraju-Account-Id": "HME-TEST-001" }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.active, true);
  assert.equal(body.status, "active");
  assert.equal(body.expiresAt, "2027-01-19 00:00:00");
  assert.equal(body.canRenew, false);
  assert.ok(body.remainingSeconds > 0);
});

test("Detail Cost Estimate subscription opens renewal during the final five days", async () => {
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: { prepare: sql => ({ bind: () => ({ first: async () => sql.includes("tw_detail_subscriptions")
      ? { starts_at: "2026-12-01 00:00:00", expires_at: "2026-12-26 00:00:00", is_active: 1, remaining_seconds: 3 * 86400 }
      : null }) }) }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/subscription", {
    headers: { "X-Teraju-Auth-Proxy-Secret": "proxy-secret", "X-Teraju-Account-Role": "homeowner", "X-Teraju-Account-Id": "HME-TEST-003" }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.active, true);
  assert.equal(body.canRenew, true);
  assert.equal(body.remainingSeconds, 3 * 86400);
});

test("Detail Cost Estimate subscription preserves expired dates and allows renewal", async () => {
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: { prepare: sql => ({ bind: () => ({ first: async () => sql.includes("tw_detail_subscriptions")
      ? { starts_at: "2026-11-20 00:00:00", expires_at: "2026-12-20 00:00:00", is_active: 0, remaining_seconds: 0 }
      : null }) }) }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/subscription", {
    headers: { "X-Teraju-Auth-Proxy-Secret": "proxy-secret", "X-Teraju-Account-Role": "homeowner", "X-Teraju-Account-Id": "HME-TEST-002" }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.active, false);
  assert.equal(body.status, "expired");
  assert.equal(body.expiresAt, "2026-12-20 00:00:00");
  assert.equal(body.remainingSeconds, 0);
  assert.equal(body.canRenew, true);
});

test("class slots endpoint reads the imported schedule from D1", async () => {
  const values = {
    "data/class-slots.json": JSON.stringify([{ id: "SLOT-1", date: "2027-01-15", startTime: "09:00", endTime: "17:00", mode: "Online", capacity: 10, active: true }]),
    "data/class-registrations.json": "[]"
  };
  const hashes = {};
  for (const [path,payload] of Object.entries(values)) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
    hashes[path] = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  }
  const env = {
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => {
            const path = params[0];
            return values[path] ? { source_sha256: hashes[path], payload_sha256: hashes[path], chunk_count: 1, migration_status: "verified" } : null;
          },
          all: async () => {
            const path = params[0];
            return { results: values[path] ? [{ chunk_index: 0, chunk_count: 1, payload: values[path] }] : [] };
          }
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/class-slots"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].id, "SLOT-1");
  assert.equal(body.items[0].remaining, 10);
});

test("global calculation rules are served from the imported D1 source", async () => {
  const source = 'let rules=[["PRELIMINARIES","PRELIMINARIES / Test","Test description","FIXED","1 LS","Quantity = 1","LS","One item","Note"]];';
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const hash = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const env = {
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => params[0] === "frontend:TerajuWorks/admin-calculation-rules.html"
            ? { source_sha256: hash, payload_sha256: hash, chunk_count: 1, migration_status: "verified" } : null,
          all: async () => ({ results: [{ chunk_index: 0, chunk_count: 1, payload: source }] })
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/calculation-rules"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.count, 1);
  assert.equal(body.rules[0].path, "PRELIMINARIES / Test");
});

test("public investor insights read account totals from D1", async () => {
  const env = {
    DB: {
      prepare: () => ({
        first: async () => ({ total: 187, homeowners: 82, contractors: 105 })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/admin?public=investor-insights"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.registeredAccounts, 187);
  assert.equal(body.homeowners, 82);
  assert.equal(body.contractors, 105);
  assert.equal(body.source, "Cloudflare D1");
});

test("contractor market endpoints require the configured admin key", async () => {
  const market = await worker.fetch(new Request("https://api.example.workers.dev/api/contractor-market"), {});
  const rateMarket = await worker.fetch(new Request("https://api.example.workers.dev/api/contractor-rate-market"), {});
  assert.equal(market.status, 401);
  assert.equal(rateMarket.status, 401);
});

test("contractor market database is read from D1 for an authorized admin", async () => {
  const payload = JSON.stringify({ schemaVersion: 2, databaseType: "contractor-quotation-database", contractors: [] });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const hash = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const env = {
    ADMIN_KEY: "admin-secret",
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => params[0] === "data/contractors/database.json"
            ? { source_sha256: hash, payload_sha256: hash, chunk_count: 1, migration_status: "verified" } : null,
          all: async () => ({ results: [{ chunk_index: 0, chunk_count: 1, payload }] })
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/contractor-market", {
    headers: { "X-Admin-Key": "admin-secret" }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.database.storage, "cloudflare-d1");
  assert.deepEqual(body.database.contractors, []);
});

test("Arqenvo visitor insights read the migrated analytics record from D1", async () => {
  const payload = JSON.stringify({ totalVisitors: 10, daily: { "2026-12-22": 2 }, locations: { "Kuala Lumpur, MY": 3 } });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const hash = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const env = {
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => params[0] === "data/analytics/arqenvo-visitors.json"
            ? { source_sha256: hash, payload_sha256: hash, chunk_count: 1, migration_status: "verified" } : null,
          all: async () => ({ results: [{ chunk_index: 0, chunk_count: 1, payload }] })
        })
      })
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/admin?public=arqenvo-visitor-insights"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.totalVisitors, 10);
  assert.equal(body.locations["Kuala Lumpur, MY"], 3);
});

test("new D1-only accounts are lazily provisioned without overwriting existing records", async () => {
  const id = "HME-20261221-23DC62";
  const account = { id, legacy_account_id: id, role: "homeowner", full_name: "Test Homeowner", email: "homeowner@example.com", phone: "", country: "MY", legacy_status: "new", created_at: "2026-12-21T00:00:00.000Z" };
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: {
      prepare: sql => ({
        bind: (...params) => ({
          first: async () => sql.includes("FROM tw_accounts") && params[0] === id ? account : null,
          all: async () => ({ results: [] })
        })
      }),
      batch: async () => []
    }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/auth?role=homeowner&id=" + id, {
    headers: {
      "X-Teraju-Auth-Proxy-Secret": "proxy-secret",
      "X-Teraju-Account-Role": "homeowner",
      "X-Teraju-Account-Id": id
    }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.homeownerId, id);
  assert.equal(body.profile.name, "Test Homeowner");
  assert.deepEqual(body.plannerRecords, { build: [], renovation: [] });
});

test("Project Control route is mounted and fails closed for an unknown contractor", async () => {
  const id = "CTR-00000000-TEST";
  const env = {
    AUTH_PROXY_SECRET: "proxy-secret",
    DB: { prepare: () => ({ bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }) }) }
  };
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/project-control?role=contractor&id=" + id + "&plannerType=build&quotationId=QT-TEST", {
    headers: {
      "X-Teraju-Auth-Proxy-Secret": "proxy-secret",
      "X-Teraju-Account-Role": "contractor",
      "X-Teraju-Account-Id": id
    }
  }), env);
  assert.equal(response.status, 404);
});


test("Admin Payment Methods is protected and defaults to Sandbox", async () => {
  const env = {
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "admin-secret",
    TOYYIBPAY_SANDBOX_SECRET_KEY: "sandbox-secret",
    TOYYIBPAY_SANDBOX_CATEGORY_CODE: "sandbox-category",
    DB: { prepare: sql => ({ bind: () => ({ first: async () => null }) }) }
  };
  const denied = await worker.fetch(new Request("https://api.example.workers.dev/api/admin?payment-methods=1"), env);
  assert.equal(denied.status, 401);
  const response = await worker.fetch(new Request("https://api.example.workers.dev/api/admin?payment-methods=1", {
    headers: { "X-Admin-Username": "admin", "X-Admin-Password": "admin-secret" }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.mode, "sandbox");
  assert.equal(body.sandboxConfigured, true);
  assert.equal(body.liveConfigured, false);
});

test("Admin Payment Methods requires explicit confirmation and configured credentials for Live", async () => {
  let storedMode = null;
  const env = {
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "admin-secret",
    TOYYIBPAY_DETAIL_LIVE_SECRET_KEY: "detail-live-secret",
    TOYYIBPAY_DETAIL_LIVE_CATEGORY_CODE: "detail-live-category",
    DB: { prepare: sql => ({ bind: (...args) => ({
      first: async () => storedMode ? { mode: storedMode, updated_at: "2026-12-23", updated_by: "admin" } : null,
      run: async () => { if (sql.includes("INSERT INTO tw_payment_gateway_settings")) storedMode = args[1]; return {}; }
    }) }) }
  };
  const headers = { "X-Admin-Username": "admin", "X-Admin-Password": "admin-secret", "Content-Type": "application/json" };
  const rejected = await worker.fetch(new Request("https://api.example.workers.dev/api/admin?payment-methods=1", {
    method: "PUT", headers, body: JSON.stringify({ mode: "live" })
  }), env);
  assert.equal(rejected.status, 400);
  assert.equal(storedMode, null);
  const accepted = await worker.fetch(new Request("https://api.example.workers.dev/api/admin?payment-methods=1", {
    method: "PUT", headers, body: JSON.stringify({ mode: "live", confirmLive: true })
  }), env);
  const body = await accepted.json();
  assert.equal(accepted.status, 200);
  assert.equal(body.mode, "live");
  assert.equal(storedMode, "live");
});

test("Detail Cost Estimate bill creation uses the Admin-selected ToyyibPay environment", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async url => {
    requestedUrl = String(url);
    return new Response(JSON.stringify([{ BillCode: "LIVE-BILL-TEST" }]), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const env = {
      AUTH_PROXY_SECRET: "proxy-secret",
      TOYYIBPAY_SANDBOX_SECRET_KEY: "sandbox-secret",
      TOYYIBPAY_SANDBOX_CATEGORY_CODE: "sandbox-category",
      TOYYIBPAY_DETAIL_LIVE_SECRET_KEY: "detail-live-secret",
      TOYYIBPAY_DETAIL_LIVE_CATEGORY_CODE: "detail-live-category",
      DB: { prepare: sql => {
        const first = async () => {
          if (sql.includes("tw_detail_subscriptions")) return null;
          if (sql.includes("FROM tw_accounts")) return { id: "HME-TEST-001", full_name: "Test User", email: "test@example.com", phone: "" };
          if (sql.includes("tw_payment_gateway_settings")) return { mode: "live" };
          return null;
        };
        return { first, bind: () => ({ first, run: async () => ({ success: true }) }) };
      } }
    };
    const response = await worker.fetch(new Request("https://api.example.workers.dev/api/subscription", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Teraju-Auth-Proxy-Secret": "proxy-secret",
        "X-Teraju-Account-Role": "homeowner",
        "X-Teraju-Account-Id": "HME-TEST-001"
      },
      body: JSON.stringify({ action: "create", plannerType: "build" })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.mode, "live");
    assert.match(requestedUrl, /^https:\/\/toyyibpay\.com\//);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
