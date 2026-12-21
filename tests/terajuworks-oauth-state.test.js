import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("OAuth callback reads newly-created state from the D1 primary", async () => {
  const source = await readFile(new URL("../workers/auth/src/index.js", import.meta.url), "utf8");
  assert.match(source, /withSession\(["']first-primary["']\)/);
  assert.match(source, /oauthDb\.prepare\("SELECT \* FROM tw_oauth_states WHERE state_hash=\? AND provider=\? AND expires_at>CURRENT_TIMESTAMP"\)/);
});
