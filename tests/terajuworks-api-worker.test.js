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
