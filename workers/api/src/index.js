const ALLOWED_ORIGINS = new Set([
  "https://terajuworks.hellogomogie.com",
  "https://works.hellogomogie.com",
  "https://terajuciptabina-eng.github.io",
  "https://terajuciptabina.hellogomogie.com"
]);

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

    return responseJson({ error: "Route not found." }, 404, cors);
  }
};
