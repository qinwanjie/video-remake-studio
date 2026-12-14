// Opens an isolated local Chrome page. Never connects to Flow.
import { chromium } from "playwright-core";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
const run = promisify(execFile);
const dir = fs.mkdtempSync(path.resolve(".data/studio/本地测试 自动选择-"));
const bin = path.join(dir, "picker");
let browser;
try {
  await run("swiftc", ["studio/flow-picker.swift", "-o", bin]);
  browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--disable-background-networking"],
  });
  const p = await browser.newPage();
  await p.route("**/*", (r) => r.abort());
  const folder = path.join(dir, "flow-12345678-1234-1234-1234-123456789012");
  fs.mkdirSync(folder);
  for (const name of [
    "input.mp4",
    "art-12345678-1234-1234-1234-123456789012.png",
  ]) {
    const file = path.join(folder, name);
    fs.writeFileSync(file, "local fixture");
    await p.setContent(
      '<title>Flow Picker local test</title><input type=file onchange="document.title=this.files[0].name">',
    );
    await p.bringToFront();
    await p.waitForTimeout(750);
    await p.click("input", { timeout: 5000 });
    await p.waitForTimeout(500);
    await run(bin, [file], { timeout: 30000 });
    await p.waitForFunction((n) => document.title === n, name, {
      timeout: 5000,
    });
    console.log("Offline Chrome picker PASS", name);
  }
} finally {
  await browser?.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
