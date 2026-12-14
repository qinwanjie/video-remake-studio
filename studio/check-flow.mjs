import assert from "node:assert/strict";
import { shortlist } from "./frames.mjs";
import {
  budget,
  submit,
  order,
  videoPrompt,
  checkSettings,
} from "./flow-ui.mjs";
for (const [duration, n, want] of [
  [10, 1, 3],
  [15, 1, 3],
  [30, 1, 6],
  [10, 6, 6],
  [10, 25, 9],
  [180, 50, 9],
]) {
  const shots = Array.from({ length: n }, (_, i) => ({
    start: (i * duration) / n,
    end: ((i + 1) * duration) / n,
  }));
  const frames = shortlist({ duration, shots }, null);
  assert.equal(frames.length, want);
  assert(
    frames.every(
      (f, i) => f.at >= 0 && f.at < duration && (!i || f.at > frames[i - 1].at),
    ),
  );
  const b = { frames, anchor: want - 1 };
  assert.equal(order(b)[0], want - 1);
  assert.equal(new Set(order(b)).size, 3);
  const prompt = videoPrompt(b, { text: "example" });
  for (const f of frames) assert(prompt.includes(f.at + "秒"));
}
assert.equal(budget(), 45);
for (const bad of [0, -1, 1.2, 10000, "45", null])
  assert.throws(() => budget(bad));
const base = { duration: 10, width: 1920, height: 1080 };
for (const [price, limit, reason] of [
  [60, 45, /超过/],
  [60, 60, /提示框/],
  [30, 45, /提示框/],
  [null, 45, /未确认/],
]) {
  let state = {};
  const fake = {
    guard: async () => {},
    find: () => null,
    click: async (name) => assert.equal(name, "設定觸發條件"),
    snap: async () => [
      ...[
        "影片",
        "素材",
        "720p",
        "16:9",
        "x 1",
        "根據素材決定時間長度 · 10 秒",
      ].map((text) => ({ checked: true, text })),
      { role: "link", text: price + " 點" },
    ],
  };
  await assert.rejects(
    submit(fake, "", base, (v) => Object.assign(state, v), limit),
    reason,
  );
  assert.equal(state.price, price ?? undefined);
  assert(!state.submitted);
}
console.log("PASS adaptive boards, Flow references, budget and missing price");

const actual = { ...base, duration: 9.933333 };
const panel = (seconds) => [
  ...["影片", "素材", "720p", "16:9", "x 1"].map((text) => ({
    role: "radiobutton",
    text,
    checked: true,
  })),
  { role: "statictext", text: "根據素材決定時間長度 · " + seconds + " 秒" },
  { role: "link", text: "27 點" },
  { role: "statictext", text: "27 點" },
];
assert.equal(checkSettings(panel(9), actual), 27);
for (const n of [9, 11]) assert.equal(checkSettings(panel(n), base), 27);
for (const n of [8.999, 11.001])
  assert.throws(() => checkSettings(panel(n), base), /超过 1 秒/);
for (const n of [0, "未知", "9..1"])
  assert.throws(() => checkSettings(panel(n), actual), /Flow 素材时长/);
for (const [index, reason] of [
  [0, /视频模式/],
  [1, /素材编辑模式/],
  [2, /720p/],
  [3, /16:9/],
  [4, /1 条/],
  [6, /预计点数/],
])
  assert.throws(
    () =>
      checkSettings(
        panel(9).filter((_, i) => i !== index),
        actual,
      ),
    reason,
  );
console.log(
  "PASS 9.933333s → 9s, ±1s boundary, invalid duration and individual settings",
);

const { readyTile } = await import("./flow-collect.mjs");
const refs = ["first.png", "second.png", "third.png"];
const tile = (text, videoThumbnail = false) => ({
  role: "group",
  text,
  ref: text,
  videoThumbnail,
});
const inputs = [...refs.map((name) => tile(name)), tile("input", true)];
const valid = tile("Edited video", true);
assert.equal(readyTile([tile("prompt"), ...inputs], refs, "prompt"), undefined);
assert.equal(
  readyTile([tile("prompt", true), ...inputs], refs, "prompt"),
  undefined,
);
assert.equal(
  readyTile([tile("Edited video"), ...inputs], refs, "prompt"),
  undefined,
);
assert.equal(readyTile([valid, ...inputs.slice(1)], refs, "prompt"), undefined);
assert.equal(readyTile([valid, ...inputs], refs, "prompt"), valid);
console.log("PASS Flow placeholders, missing inputs, playable result");
