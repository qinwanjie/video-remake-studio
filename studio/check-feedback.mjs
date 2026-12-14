// node --experimental-test-module-mocks studio/check-feedback.mjs
import { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const dir = fs.mkdtempSync(path.resolve(".data/studio/feedback-test-"));
const calls = [];
const fixture = path.join(dir,"fixture.png");
const {execFileSync}=await import("node:child_process");
execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=blue:s=360x640","-frames:v","1",fixture]);
mock.module("../lib/codex.mjs", {
  exports: {
    runStructuredCodex: async (folder, schema, prompt, inputs) => {
      if (folder.includes("continuity-")) {
        assert.equal(inputs.length, 3);
        return { status: "review", reason: "帽檐不同", issues: "2" };
      }
      if (folder.includes("audit-"))
        return { status: "pass", reason: "符合要求" };
      assert.equal(inputs.length, 7);
      assert.equal(path.basename(inputs[3]), "previous-2.png");
      return {
        anchor: "3",
        identity: "蓝色帽沿",
        first: "",
        second: "低头",
        third: "眼神坚定",
        question: "",
        plan: "蓝衣角色造型",
        hero: "",
        useRefs: "no",
        diagnosis: "观察",
      };
    },
  },
});
mock.module("./artwork.mjs", {
  exports: {
    artwork: async (provider, prompt, folder, inputs) => {
      calls.push({ provider, prompt, inputs });
      return {
        model: "test",
        bytes: fs.readFileSync(fixture),
      };
    },
    storeImages: () => assert.fail(),
  },
});
const { submitBoard, board } = await import("./frames.mjs");
const save = (name, data) =>
  fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
const frames = [1, 2, 3].map((at) => ({
  at,
  label: "图" + at,
  selected: 0,
  approved: true,
  images: [{ file: "previous-" + at + ".png" }],
}));
try {
  save("base.json", { duration: 5 });
  save("revisions.json", [{ text: "旧角色", refs: ["fixture.png"] }]);
  frames[1].images.push({ file: "not-selected.png" });
  save("board-1.json", { version: 1, seq: 1, frames });
  for (const f of frames)
    fs.copyFileSync(
      fixture,
      path.join(dir, "still-" + f.at * 1000 + ".jpg"),
    );
  const request = {
    op: "feedback",
    version: 1,
    seq: 1,
    provider: "nano",
    text: "蓝衣角色第二张再低头一点，第三张眼神更坚定，第一张不动",
  };
  const state = await submitBoard(dir, request);
  assert.deepEqual(
    state.frames.map((f) => !!f.busy),
    [false, true, true],
  );
  for (let i = 0; i < 150 && board(dir).checking; i++)
    await new Promise((r) => setTimeout(r, 20));
  const updated = board(dir);
  assert.deepEqual(updated.frames[0], frames[0]);
  assert.deepEqual(
    updated.frames.map((f) => f.images.length),
    [1, 3, 2],
  );
  assert.deepEqual(
    updated.frames.map((f) => f.approved),
    [true, false, false],
  );
  assert.equal(updated.feedback[0].text, request.text);
  assert.equal(calls.length, 2);
  const anchor = updated.frames[2].images.at(-1).file;
  assert.equal(path.basename(calls[0].inputs[1]), "previous-3.png");
  assert.equal(path.basename(calls[1].inputs[1]), anchor);
  assert.equal(updated.frames[1].images.at(-1).lookFile, anchor);
  assert.deepEqual(updated.looks, [anchor]);
  assert.equal(updated.checks[0].pass, false);
  assert.equal(updated.checks[0].issues, "2");
  assert.equal(updated.checks[0].files[2], anchor);
  assert.ok(calls.every((c) => !c.prompt.includes("旧角色")));
  assert.ok(updated.frames[1].images.at(-1).audit.pass);
  await assert.rejects(submitBoard(dir, request), /已更新/);
  console.log("PASS", updated.feedback[0].notes);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
