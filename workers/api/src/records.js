export async function readStagedRecord(env, sourcePath) {
  const meta = await env.DB.prepare(
    "SELECT source_sha256,payload_sha256,chunk_count,migration_status FROM tw_app_records WHERE source_path=?"
  ).bind(sourcePath).first();
  if (!meta || !["verified","active"].includes(meta.migration_status)) return null;
  const rows = (await env.DB.prepare(
    "SELECT chunk_index,chunk_count,payload FROM tw_app_record_chunks WHERE source_path=? ORDER BY chunk_index"
  ).bind(sourcePath).all())?.results || [];
  const count = Number(meta.chunk_count);
  if (!Number.isInteger(count) || count < 1 || rows.length !== count ||
      rows.some((row,index)=>Number(row.chunk_index)!==index||Number(row.chunk_count)!==count)) {
    throw new Error("Staged D1 record chunks are incomplete: " + sourcePath);
  }
  const text = rows.map(row=>row.payload).join("");
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  const hash = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  if (hash !== meta.payload_sha256) throw new Error("Staged D1 record checksum mismatch: " + sourcePath);
  return { text, sha: meta.source_sha256, payloadSha256: hash };
}

export async function writeStagedRecord(env, sourcePath, text, metadata = {}) {
  const payload = String(text);
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  const hash = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const chars = Array.from(payload);
  const chunks = [];
  for (let offset=0; offset<chars.length; offset+=30000) chunks.push(chars.slice(offset,offset+30000).join(""));
  if (!chunks.length) chunks.push("");
  const recordType = metadata.recordType || "legacy_json";
  const statements = [
    env.DB.prepare(
      "INSERT INTO tw_app_records(source_path,record_type,owner_account_id,owner_legacy_id,owner_role,planner_type,country,source_commit_sha,source_sha256,payload_sha256,payload_bytes,chunk_count,migration_status,verified_at,updated_at) VALUES(?,?,NULL,NULL,NULL,NULL,NULL,NULL,?,?,?,?, 'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(source_path) DO UPDATE SET record_type=excluded.record_type,source_sha256=excluded.source_sha256,payload_sha256=excluded.payload_sha256,payload_bytes=excluded.payload_bytes,chunk_count=excluded.chunk_count,migration_status='active',verified_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP"
    ).bind(sourcePath,recordType,hash,hash,bytes.length,chunks.length),
    env.DB.prepare("DELETE FROM tw_app_record_chunks WHERE source_path=?").bind(sourcePath),
    ...chunks.map((chunk,index)=>env.DB.prepare("INSERT INTO tw_app_record_chunks(source_path,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(sourcePath,index,chunks.length,chunk))
  ];
  await env.DB.batch(statements);
  const check = await readStagedRecord(env,sourcePath);
  if (!check || check.payloadSha256 !== hash || check.text !== payload) throw new Error("D1 write verification failed: " + sourcePath);
  return {sha:hash};
}
