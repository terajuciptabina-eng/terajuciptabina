import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("OAuth callback reads newly-created state from the D1 primary", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /withSession\(["']first-primary["']\)/);
  assert.match(source, /oauthDb\.prepare\("SELECT \* FROM tw_oauth_states WHERE state_hash=\? AND provider=\? AND expires_at>CURRENT_TIMESTAMP"\)/);
});


test("Facebook OAuth uses the current Graph API version consistently", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /facebook\.com\/v26\.0\/dialog\/oauth/);
  assert.match(source, /graph\.facebook\.com\/v26\.0\/oauth\/access_token/);
  assert.match(source, /graph\.facebook\.com\/v26\.0\/debug_token/);
  assert.match(source, /graph\.facebook\.com\/v26\.0\/me/);
  assert.doesNotMatch(source, /facebook\.com\/v21\.0/);
});


test("Facebook OAuth callback reports granular safe token-processing stages", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  for (const stage of ["facebook_token_body_read", "facebook_token_json_parse", "facebook_appsecret_proof", "facebook_debug_token_fetch", "facebook_debug_token_parse", "facebook_profile_fetch", "facebook_profile_parse"]) assert.ok(source.includes(stage), "missing diagnostic stage: " + stage);
  assert.match(source, /Facebook token response missing required fields/);
});


test("Facebook App Secret Proof imports the HMAC key with the Web Crypto signature", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /crypto\.subtle\.importKey\("raw",enc\.encode\(e\.FACEBOOK_APP_SECRET\),\{name:"HMAC",hash:"SHA-256"\},false,\["sign"\]\)/);
  assert.doesNotMatch(source, /importKey\("raw",enc\.encode\(e\.FACEBOOK_APP_SECRET\),"HMAC",\{/);
});


test("First-time verified OAuth users are registered instead of redirected to password signup", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /stage="create_oauth_account";const accountId=/);
  assert.match(source, /INSERT OR IGNORE INTO tw_accounts\(id,role,full_name,email,country,email_verified_at\)/);
  assert.doesNotMatch(source, /oauth=signup_required/);
  assert.match(source, /stage="link_identity";await e\.DB\.prepare\("INSERT OR IGNORE INTO tw_oauth_identities/);
});


test("OAuth resolves imported legacy accounts by preserved profile email without changing workspace", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /json_extract\(profile_json, '\$\.email'\)/);
  assert.match(source, /never change its role/i);
  assert.match(source, /candidates\.length>1/);
  assert.match(source, /UPDATE tw_accounts SET email=\?,updated_at=CURRENT_TIMESTAMP WHERE id=\?/);
});

test("legacy ID signup is handled by the Cloudflare Auth Worker and stores account chunks in D1", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /u\.pathname===["']\/auth\/legacy-signup["']/);
  assert.match(source, /INSERT INTO tw_accounts\(id,legacy_account_id,role,full_name,email,phone,country,profile_json,legacy_status,password_hash,password_salt,email_verified_at\)/);
  assert.match(source, /saveLegacyAccountRecord\(e,account,record\)/);
  assert.match(source, /tw_legacy_record_chunks/);
  assert.match(source, /Set-Cookie/);
});

test("legacy ID login verifies the account role and creates a D1 session", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /u\.pathname===["']\/auth\/legacy-login["']/);
  assert.match(source, /WHERE \(id=\? OR legacy_account_id=\?\) AND role=\? LIMIT 1/);
  assert.match(source, /const sessionToken=await session\(e,a\)/);
  assert.match(source, /password_hash\)return json\(\{error:/);
});

test("legacy account data API proxy now targets the Cloudflare API Worker", async () => {
  const config = await readFile(new URL("../workers/auth/wrangler.toml", import.meta.url), "utf8");
  assert.match(config, /DATA_API_BASE = "https:\/\/api\.hellogomogie\.com"/);
  assert.doesNotMatch(config, /vercel\.app/);
});
