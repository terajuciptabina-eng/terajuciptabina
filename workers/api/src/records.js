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
