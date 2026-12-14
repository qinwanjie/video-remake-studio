import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";

const store = path.resolve(".data/studio");
const root = fs.mkdtempSync(store + "/smoke-");
const folder = root + "/.data/studio";
let server;
try {
  fs.mkdirSync(folder, { recursive: true });
  for (const name of ["env", "models", "ocr"]) {
    fs.accessSync(store + "/" + name);
    fs.symlinkSync(store + "/" + name, folder + "/" + name);
  }
  for (const name of ["studio", "lib"])
    fs.cpSync(name, root + "/" + name, { recursive: true });
  const file = root + "/test.mp4";
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=8:duration=2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    file,
  ]);
  server = spawn(process.execPath, ["studio/server.mjs"], {
    cwd: root,
    env: { ...process.env, STUDIO_PORT: process.env.TEST_PORT || "15187" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = await Promise.race([
    once(server.stdout, "data").then(([buf]) => buf.toString().trim()),
    once(server, "exit").then(() => {
      throw Error("测试服务未能启动");
    }),
  ]);
  const request = async (route, body) => {
    const response = await fetch(
      url + route,
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "X-Studio": "1" },
            body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
          },
    );
    const data = await response.json();
    assert.ok(response.ok, JSON.stringify(data));
    return data;
  };
  assert.deepEqual(await request("/jobs"), []);
  const { id } = await request(
    "/upload?name=test.mp4&full=1",
    fs.readFileSync(file),
  );
  const dir = folder + "/jobs/" + id;
  let job;
  for (let i = 0; i < 240; i++) {
    await delay(500);
    job = await request("/jobs/" + id);
    if (job.status === "ready") break;
    if (job.status === "error") {
      const log = dir + "/failure.log";
      throw Error(
        job.error +
          " " +
          (fs.existsSync(log) ? fs.readFileSync(log, "utf8").slice(-1400) : ""),
      );
    }
  }
  assert.equal(job.status, "ready");
  assert.ok(job.base && job.adaptive && fs.existsSync(dir + "/motion.json"));
  assert.equal(job.ai, false);
  const heic = root + "/fixture.heic";
  execFileSync("swift", ["studio/check-heic.swift", dir + "/frame-0.jpg", heic]);
  const photo = await request("/ref/" + id, fs.readFileSync(heic));
  assert.equal(photo.converted, true);
  assert.match(photo.ref, /\.jpg$/);
  let { board } = await request("/approve/" + id, {
    version: 0,
    provider: "manual",
    text: "保留构图和镜头节奏",
    refs: [photo.ref],
  });
  assert.equal(board.frames.length, 3);
  const change = async (op, index, ref) =>
    (board = await request("/board/" + id, {
      op,
      index,
      ref,
      version: board.version,
      seq: board.seq,
    }));
  for (const index of board.frames.keys()) {
    const { ref } = await request(
      "/ref/" + id,
      fs.readFileSync(dir + "/frame-" + index + ".jpg"),
    );
    await change("import", index, ref);
    await change("approve", index);
  }
  await change("confirm");
  const pack = await request("/pack/" + id, {
    version: board.version,
    seq: board.seq,
  });
  const zip = await fetch(url + pack.url);
  assert.equal(zip.status, 200);
  fs.writeFileSync(root + "/pack.zip", Buffer.from(await zip.arrayBuffer()));
  const contents = execFileSync("unzip", ["-Z1", root + "/pack.zip"], {
    encoding: "utf8",
  });
  assert.match(contents, /approved\/frames.json/);
  assert.match(contents, /input-01.mp4/);
  console.log("本地测试通过 · 高精度分析、HEIC 转换、手动导入、确认关键帧、下载制作包");
} finally {
  server?.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
