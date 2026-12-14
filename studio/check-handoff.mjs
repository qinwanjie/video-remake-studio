// node --experimental-test-module-mocks studio/check-handoff.mjs
import { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { restoreInputs } from "./flow-handoff.mjs";
const dir = fs.mkdtempSync(path.resolve(".data/studio/handoff-"));
const base = { duration: 10, width: 1080, height: 1920 };
const b = {
  version: 2,
  seq: 21,
  confirmed: true,
  frames: ["a", "b", "c"].map((file) => ({ images: [{ file }], selected: 0 })),
};
const id = "test",
  url = "https://flow.google.com/project/abcd";
let rows = [],
  calls = [],
  submitted = 0,
  collected = 0;
const a = {
  guard: async () => {},
  focus: async () => {},
  snap: async () => rows,
  find: (r, t) => r.find((x) => x.text === t),
};
const button = (text) => ({ role: "button", text });
const group = (text) => ({ role: "group", text });
const selected = [
  group("input"),
  { role: "statictext", text: "input" },
  button("新增至提示詞"),
];
const files = ["input.mp4", "c", "a", "b"];
const forbidden = () => {
  throw Error("unexpected restart");
};
mock.module("./flow-ui.mjs", {
  exports: {
    ui: (win, project) => {
      assert.equal(project, url);
      return a;
    },
    budget: (n) => n,
    run: forbidden,
    order: forbidden,
    videoPrompt: forbidden,
    createWindow: forbidden,
    configure: forbidden,
    attach: async (_, f, n, skip) => {
      calls.push([path.basename(f), n, skip]);
      if (n === 2) throw Error("授权暂停");
    },
    submit: async (_, prompt, base, save, limit) => {
      assert.equal(limit, 100);
      submitted++;
      save({ submitted: Date.now() });
    },
  },
});
mock.module("./flow-collect.mjs", {
  exports: {
    collect: async () => {
      collected++;
      throw Error("test stop");
    },
  },
});
const { flowState, startFlow } = await import("./flow.mjs");
const save = (extra = {}) =>
  fs.writeFileSync(
    dir + "/flow.json",
    JSON.stringify({
      id,
      url,
      status: "error",
      window: {},
      updated: 1,
      limit: 45,
      seq: 21,
      version: 2,
      references: [3, 1, 2],
      prompt: "test",
      ...extra,
    }),
  );
const request = (action) => ({
  id,
  version: 2,
  seq: 21,
  action,
  updated: flowState(dir).updated,
  limit: 100,
});
const run = async (action, extra = {}) => {
  startFlow(dir, b, base, { ...request(action), ...extra }, forbidden);
  for (let i = 0; i < 100; i++) {
    await delay(30);
    if (["paused", "error"].includes(flowState(dir).status))
      return flowState(dir);
  }
  throw Error("timeout");
};
try {
  fs.mkdirSync(dir + "/flow-test");
  fs.writeFileSync(dir + "/flow-test/input.mp4", "");
  save();
  rows = selected;
  const stale = request("continue");
  const s = await run("continue");
  assert.equal(s.status, "paused");
  assert.equal(s.completed, 1);
  assert.equal(s.limit, 100);
  assert.deepEqual(calls, [
    ["input.mp4", 1, true],
    ["c", 2, false],
  ]);
  assert.throws(() => startFlow(dir, b, base, stale, forbidden), /进度已变化/);
  rows = [button("素材"), group("input")];
  await assert.rejects(restoreInputs(a, files, 1, false), /重试/);
  assert.deepEqual(await restoreInputs(a, files, 1, true), {
    count: 1,
    skip: false,
  });
  rows.push(button("素材"), group("c"));
  assert.equal((await restoreInputs(a, files, 1, false)).count, 2);
  rows.push(button("同意"));
  await assert.rejects(restoreInputs(a, files, 1, false), /授权/);
  rows = files.flatMap((f) => [button("素材"), group(f)]);
  save({ completed: 4 });
  await run("continue");
  assert.equal(submitted, 1);
  assert.equal(collected, 1);
  assert.throws(
    () => startFlow(dir, b, base, request("retry"), forbidden),
    /已提交/,
  );
  await run(undefined, { resume: true });
  assert.equal(submitted, 1);
  assert.equal(collected, 2);
  save();
  await run("collect");
  assert.equal(submitted, 1);
  assert.equal(collected, 3);
  console.log(
    "PASS legacy upload, progress, retry, manual attach, consent, stale click, budget, collect only",
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
