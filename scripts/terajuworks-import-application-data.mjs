// Production import authorized after dry-run, owner reconciliation and verified private R2 backup.
// Adds the Arqenvo visitor analytics snapshot from its dedicated source branch.
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const confirmation = args.find(value => value.startsWith("--confirm-import="))?.split("=")[1] || "";
if (apply && confirmation !== "IMPORT") {
  throw new Error("Write mode requires both --apply and --confirm-import=IMPORT.");
}

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";
const githubToken = process.env.GITHUB_TOKEN || "";
const databaseId = process.env.D1_DATABASE_ID || "840cd1a0-53f9-4303-99b1-dcf0976ca49b";
const backendRepo = "terajuciptabina-eng/terajuciptabina";
const frontendRepo = "terajuciptabina-eng/Terajuworks";
if (!accountId || !apiToken || !githubToken) {
  throw new Error("Missing Cloudflare account/token or GitHub read token.");
}

const d1Url = "https://api.cloudflare.com/client/v4/accounts/" + accountId + "/d1/database/" + databaseId + "/query";
const githubHeaders = {
  Authorization: "Bearer " + githubToken,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28"
};

async function githubJson(url) {
  const response = await fetch(url, { headers: githubHeaders });
  const payload = await response.json();
  if (!response.ok) throw new Error("GitHub read failed (" + response.status + "): " + url);
  return payload;
}

async function d1Request(body) {
  const response = await fetch(d1Url, {
    method: "POST",
    headers: { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  if (!response.ok || payload.success !== true) {
    throw new Error("Cloudflare D1 request failed: " + JSON.stringify(payload.errors || payload));
  }
  return payload.result || [];
}

async function d1Query(sql, params = []) {
  const result = await d1Request({ sql, params });
  return result[0]?.results || [];
}

async function d1Batch(batch) {
  if (!batch.length) return [];
  return await d1Request({ batch });
}

async function getMainCommit(repo) {
  const ref = await githubJson("https://api.github.com/repos/" + repo + "/git/ref/heads/main");
  return ref.object.sha;
}

async function getBranchCommit(repo, branch) {
  const ref = await githubJson("https://api.github.com/repos/" + repo + "/git/ref/heads/" + encodeURIComponent(branch));
  return ref.object.sha;
}

async function getTree(repo, sha) {
  const result = await githubJson("https://api.github.com/repos/" + repo + "/git/trees/" + sha + "?recursive=1");
  if (result.truncated) throw new Error("GitHub tree is truncated for " + repo);
  return result.tree || [];
}

async function readRaw(repo, sha, path) {
  const url = "https://raw.githubusercontent.com/" + repo + "/" + sha + "/" + path;
  const response = await fetch(url);
  if (!response.ok) throw new Error("Unable to read source file " + repo + "/" + path + " (" + response.status + ")");
  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, text: buffer.toString("utf8") };
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function chunkText(value, maxChars = 30000) {
  const chars = Array.from(value);
  const chunks = [];
  for (let offset = 0; offset < chars.length; offset += maxChars) {
    chunks.push(chars.slice(offset, offset + maxChars).join(""));
  }
  return chunks.length ? chunks : [""];
}

function accountPathId(path) {
  const parts = path.split("/");
  if (parts.length !== 6 || parts[0] !== "data" || parts[1] !== "project-control" || parts[2] !== "contractors") return null;
  return parts[3].toUpperCase();
}

function recordType(path) {
  if (path.startsWith("data/project-control/")) return path.endsWith(".progress.json") ? "project_progress" : "project_control";
  if (path === "data/class-slots.json") return "class_slots";
  if (path === "data/class-registrations.json") return "class_registrations";
  if (path === "data/contractors/database.json") return "contractor_market";
  if (path === "data/development-log.json") return "development_log";
  if (path === "data/analytics/arqenvo-visitors.json") return "visitor_analytics";
  if (path === "data/calculation-rules.json") return "calculation_rules_data";
  if (path === "data/rates/default.json") return "default_rate";
  if (path.startsWith("data/rates/states/")) return "state_rate";
  if (path === "data/rates/country-comparison-2026.json") return "country_rate_comparison";
  if (path === "data/rates/buildplanner-v2-rate-migration.json") return "rate_migration";
  return "legacy_json";
}

function plannerType(path) {
  const parts = path.split("/");
  if (parts[0] === "data" && parts[1] === "project-control" && (parts[4] === "build" || parts[4] === "renovation")) return parts[4];
  return "";
}

async function buildSourceRecords() {
  const backendSha = await getMainCommit(backendRepo);
  const frontendSha = await getMainCommit(frontendRepo);
  const backendTree = await getTree(backendRepo, backendSha);
  const backendFiles = backendTree.filter(file =>
    file.type === "blob" &&
    file.path.startsWith("data/") &&
    file.path.endsWith(".json") &&
    !file.path.startsWith("data/users/") &&
    file.path !== "data/analytics/arqenvo-visitors.json"
  );

  const frontendRulePaths = [
    "TerajuWorks/admin-calculation-rules.html",
    "TerajuWorks/shared/calculation-rules-ui.css"
  ];
  const analyticsSha = await getBranchCommit(backendRepo, "arqenvo-visitor-analytics");
  const sourceSpecs = [
    ...backendFiles.map(file => ({ repo: backendRepo, sha: backendSha, path: file.path, sourcePath: file.path, sourceType: "json" })),
    { repo: backendRepo, sha: analyticsSha, path: "data/analytics/arqenvo-visitors.json", sourcePath: "data/analytics/arqenvo-visitors.json", sourceType: "json" },
    ...frontendRulePaths.map(path => ({
      repo: frontendRepo,
      sha: frontendSha,
      path,
      sourcePath: "frontend:" + path,
      sourceType: "text"
    }))
  ];

  const accountRows = await d1Query("SELECT id, legacy_account_id, role FROM tw_accounts WHERE legacy_account_id IS NOT NULL;");
  const accountMap = new Map();
  for (const row of accountRows) {
    accountMap.set(String(row.id).toUpperCase(), row.id);
    accountMap.set(String(row.legacy_account_id).toUpperCase(), row.id);
  }

  const records = [];
  const missingOwners = [];
  for (let offset = 0; offset < sourceSpecs.length; offset += 8) {
    const batch = await Promise.all(sourceSpecs.slice(offset, offset + 8).map(async spec => {
      const raw = await readRaw(spec.repo, spec.sha, spec.path);
      let parsed = null;
      if (spec.sourceType === "json") {
        try { parsed = JSON.parse(raw.text.replace(/^\uFEFF/, "")); }
        catch { throw new Error("Invalid JSON source file: " + spec.path); }
      }
      const ownerLegacyId = spec.repo === backendRepo ? accountPathId(spec.path) : null;
      const ownerAccountId = ownerLegacyId ? (accountMap.get(ownerLegacyId) || "") : "";
      if (ownerLegacyId && !ownerAccountId) missingOwners.push(ownerLegacyId);
      const planner = spec.repo === backendRepo ? plannerType(spec.path) : "";
      const isRate = spec.path.startsWith("data/rates/");
      const country = parsed && typeof parsed === "object" && parsed.country
        ? String(parsed.country).toUpperCase()
        : (isRate && (spec.path === "data/rates/default.json" || spec.path.startsWith("data/rates/states/")) ? "MY" : "");
      const chunks = chunkText(raw.text);
      return {
        sourcePath: spec.sourcePath,
        recordType: spec.repo === frontendRepo ? "calculation_rules_source" : recordType(spec.path),
        ownerAccountId,
        ownerLegacyId: ownerLegacyId || "",
        ownerRole: ownerLegacyId ? "contractor" : "",
        plannerType: planner,
        country,
        sourceCommitSha: spec.sha,
        sourceSha256: sha256(raw.buffer),
        payloadSha256: sha256(Buffer.from(raw.text, "utf8")),
        payloadBytes: raw.buffer.length,
        chunks
      };
    }));
    records.push(...batch);
  }

  return { backendSha, frontendSha, records, missingOwners, accountCount: accountRows.length };
}

async function verifyExistingRecord(record) {
  const rows = await d1Query(
    "SELECT payload_sha256, migration_status FROM tw_app_records WHERE source_path = ?;",
    [record.sourcePath]
  );
  const existing = rows[0];
  if (!existing) return "new";
  if (existing.migration_status === "active" && existing.payload_sha256 !== record.payloadSha256) {
    throw new Error("Refusing to overwrite an active D1 record with a different source: " + record.sourcePath);
  }
  if ((existing.migration_status === "verified" || existing.migration_status === "active") &&
      existing.payload_sha256 === record.payloadSha256) return "already_verified";
  return "refresh";
}

async function stageRecord(record) {
  const mode = await verifyExistingRecord(record);
  if (mode === "already_verified") return "skipped_verified";

  const metadataSql = "INSERT INTO tw_app_records (source_path, record_type, owner_account_id, owner_legacy_id, owner_role, planner_type, country, source_commit_sha, source_sha256, payload_sha256, payload_bytes, chunk_count, migration_status, verified_at, updated_at) " +
    "VALUES (?, ?, NULLIF(?, ''), NULLIF(?, ''), NULLIF(?, ''), NULLIF(?, ''), NULLIF(?, ''), ?, ?, ?, ?, ?, 'staged', NULL, CURRENT_TIMESTAMP) " +
    "ON CONFLICT(source_path) DO UPDATE SET record_type=excluded.record_type, owner_account_id=excluded.owner_account_id, owner_legacy_id=excluded.owner_legacy_id, owner_role=excluded.owner_role, planner_type=excluded.planner_type, country=excluded.country, source_commit_sha=excluded.source_commit_sha, source_sha256=excluded.source_sha256, payload_sha256=excluded.payload_sha256, payload_bytes=excluded.payload_bytes, chunk_count=excluded.chunk_count, migration_status='staged', verified_at=NULL, updated_at=CURRENT_TIMESTAMP;";
  await d1Batch([
    { sql: metadataSql, params: [
      record.sourcePath, record.recordType, record.ownerAccountId, record.ownerLegacyId, record.ownerRole,
      record.plannerType, record.country, record.sourceCommitSha, record.sourceSha256,
      record.payloadSha256, String(record.payloadBytes), String(record.chunks.length)
    ] },
    { sql: "DELETE FROM tw_app_record_chunks WHERE source_path = ?;", params: [record.sourcePath] }
  ]);

  for (let offset = 0; offset < record.chunks.length; offset += 20) {
    const inserts = record.chunks.slice(offset, offset + 20).map((payload, index) => ({
      sql: "INSERT INTO tw_app_record_chunks (source_path, chunk_index, chunk_count, payload) VALUES (?, ?, ?, ?);",
      params: [record.sourcePath, String(offset + index), String(record.chunks.length), payload]
    }));
    await d1Batch(inserts);
  }

  const storedRows = await d1Query(
    "SELECT chunk_index, chunk_count, payload FROM tw_app_record_chunks WHERE source_path = ? ORDER BY chunk_index;",
    [record.sourcePath]
  );
  if (storedRows.length !== record.chunks.length) throw new Error("Chunk count mismatch after D1 write: " + record.sourcePath);
  if (storedRows.some((row, index) => Number(row.chunk_index) !== index || Number(row.chunk_count) !== record.chunks.length)) {
    throw new Error("Chunk index/count mismatch after D1 write: " + record.sourcePath);
  }
  const storedText = storedRows.map(row => row.payload).join("");
  if (Buffer.byteLength(storedText, "utf8") !== record.payloadBytes || sha256(Buffer.from(storedText, "utf8")) !== record.payloadSha256) {
    throw new Error("D1 payload checksum mismatch after write: " + record.sourcePath);
  }
  await d1Batch([{
    sql: "UPDATE tw_app_records SET migration_status='verified', verified_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE source_path = ?;",
    params: [record.sourcePath]
  }]);
  return "imported_verified";
}

async function main() {
  const tables = await d1Query("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('tw_app_records','tw_app_record_chunks','tw_data_migration_runs');");
  const tableNames = new Set(tables.map(row => row.name));
  for (const name of ["tw_app_records", "tw_app_record_chunks", "tw_data_migration_runs"]) {
    if (!tableNames.has(name)) throw new Error("Missing D1 staging table: " + name);
  }

  const source = await buildSourceRecords();
  const ownerMissing = [...new Set(source.missingOwners)];
  const counts = {};
  let totalBytes = 0;
  for (const record of source.records) {
    counts[record.recordType] = (counts[record.recordType] || 0) + 1;
    totalBytes += record.payloadBytes;
  }
  const summary = {
    mode: apply ? "apply" : "dry-run",
    backendCommit: source.backendSha,
    frontendCommit: source.frontendSha,
    accountRowsInD1: source.accountCount,
    records: source.records.length,
    bytes: totalBytes,
    chunkRows: source.records.reduce((sum, record) => sum + record.chunks.length, 0),
    byType: counts,
    projectControlOwnersMissingInD1: ownerMissing.length,
    orphanProjectControlOwnerIds: ownerMissing
  };
  console.log("TERAJUWORKS_DATA_IMPORT_PREFLIGHT=" + JSON.stringify(summary));
  if (!apply) {
    console.log("DRY_RUN_ONLY=PASS");
    return;
  }

  const runId = "tw-app-" + source.backendSha.slice(0, 12) + "-" + source.frontendSha.slice(0, 12);
  const sourceRef = "backend:main@" + source.backendSha + ";frontend:main@" + source.frontendSha;
  const countsJson = JSON.stringify({ byType: counts, bytes: totalBytes, chunkRows: summary.chunkRows });
  await d1Batch([{
    sql: "INSERT INTO tw_data_migration_runs (run_id, source_ref, source_commit_sha, status, planned_records, imported_records, verified_records, failed_records, counts_json, started_at, completed_at, last_error) " +
      "VALUES (?, ?, ?, 'running', ?, 0, 0, 0, ?, CURRENT_TIMESTAMP, NULL, NULL) " +
      "ON CONFLICT(run_id) DO UPDATE SET status='running', planned_records=excluded.planned_records, imported_records=0, verified_records=0, failed_records=0, counts_json=excluded.counts_json, started_at=CURRENT_TIMESTAMP, completed_at=NULL, last_error=NULL;",
    params: [runId, sourceRef, source.backendSha, String(source.records.length), countsJson]
  }]);

  let imported = 0;
  let skipped = 0;
  try {
    for (const record of source.records) {
      const result = await stageRecord(record);
      if (result === "skipped_verified") skipped++;
      else imported++;
    }
    await d1Batch([{
      sql: "UPDATE tw_data_migration_runs SET status='verified', imported_records=?, verified_records=?, failed_records=0, completed_at=CURRENT_TIMESTAMP, last_error=NULL WHERE run_id=?;",
      params: [String(imported), String(source.records.length), runId]
    }]);
    console.log("TERAJUWORKS_DATA_IMPORT_RESULT=" + JSON.stringify({ runId, imported, skipped, verified: source.records.length, status: "verified" }));
  } catch (error) {
    await d1Batch([{
      sql: "UPDATE tw_data_migration_runs SET status='failed', imported_records=?, verified_records=?, failed_records=?, completed_at=CURRENT_TIMESTAMP, last_error=? WHERE run_id=?;",
      params: [String(imported), String(skipped), String(source.records.length - imported - skipped), String(error.message || error).slice(0, 1000), runId]
    }]).catch(() => {});
    throw error;
  }
}

main().catch(error => {
  console.error("TerajuWorks application-data migration failed:", error.message || error);
  process.exitCode = 1;
});
