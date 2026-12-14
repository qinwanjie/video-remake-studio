// Exercise the real subprocess boundary without calling an image service.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const dir = fs.mkdtempSync(path.resolve(".data/studio/artwork-test-"));
try {
  process.env.CODEX_HOME = dir;
  process.env.CODEX_BIN = path.join(dir, "test-cli.cjs");
  fs.writeFileSync(process.env.CODEX_BIN, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const input = fs.readFileSync(0, "utf8");
if (args.at(-1) !== "-" || !input.endsWith("保留原片动作\\n第二行")) {
  console.error("No prompt provided via stdin.");
  process.exit(1);
}
if (args.includes("quota.jpg")) {
  console.error("rate limit");
  process.exit(1);
}
require("node:assert/strict").deepEqual(args.slice(-6),
  ["--image","1.jpg","--image","2.jpg","--json","-"]);
const thread_id = require("node:crypto").randomUUID();
const out = "generated_images/" + thread_id;
fs.mkdirSync(out, {recursive:true});
fs.writeFileSync(out + "/exec-123.png","fixture");
console.log(JSON.stringify({type:"thread.started", thread_id}));
`, { mode: 0o700 });
  const { gptArtwork } = await import("../lib/media-providers.mjs");
  const run = (refs) => gptArtwork("保留原片动作\n第二行", dir, refs);
  assert.equal((await run(["1.jpg", "2.jpg"])).bytes.toString(), "fixture");
  await assert.rejects(run(["quota.jpg"]), /请求频率/);
  console.log("PASS: multiple references, multiline stdin, quota error");
} finally {
  fs.rmSync(dir, {recursive:true,force:true});
}
