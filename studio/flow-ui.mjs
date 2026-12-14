import {
  countInputs,
  named,
  busyUpload,
  promptBlock,
} from "./flow-handoff.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
export const run = async (bin, args) =>
  (
    await promisify(execFile)(bin, args, { maxBuffer: 12e6, timeout: 90000 })
  ).stdout.trim();
export const ad = async (...args) => {
  const out = JSON.parse(
    await run(process.env.HOME + "/.local/bin/agent-desktop", args),
  );
  if (!out.ok) throw Error("无法操作 Chrome，请检查辅助功能权限");
  return out.data;
};
const osa = (cmd) => run("osascript", ["-e", cmd]);
export async function createWindow(project = "https://flow.google.com/") {
  if (!/^https:\/\/flow\.google\.com\/(project\/[a-f0-9-]+)?$/.test(project))
    throw Error("Flow 项目地址无效");
  const status = await ad("status");
  if (status.permissions?.accessibility?.state !== "granted")
    throw Error("启动工作台的应用缺少 macOS 辅助功能权限，请授权后重新启动");
  if (project !== "https://flow.google.com/") {
    const front = await osa(
      'tell application "Google Chrome" to get id of front window',
    ).catch(() => "");
    const w = (await ad("list-windows", "--app", "Google Chrome")).find(
      (x) => x.is_focused && /Flow/.test(x.title),
    );
    if (w && /^\d+$/.test(front)) {
      const candidate = { id: front, win: w.id };
      if ((await ui(candidate).url()).split(/[?#]/)[0] === project)
        return candidate;
    }
  }
  const id = await osa(
    'tell application "Google Chrome"\nactivate\nset w to make new window\nset URL of active tab of w to "' +
      project +
      '"\nreturn id of w\nend tell',
  );
  for (let i = 0; i < 40; i++) {
    await wait(500);
    const win = (await ad("list-windows", "--app", "Google Chrome")).find(
      (w) => w.is_focused && /Flow/.test(w.title),
    );
    if (win) return { id, win: win.id };
  }
  throw Error("没有找到 Flow 窗口，请先登录 Chrome 中的 Google Flow");
}
export function ui({ id, win }, project) {
  if (!/^\d+$/.test(id) || !/^w-\d+$/.test(win)) throw Error("窗口已失效");
  const args = ["--app", "Google Chrome", "--window-id", win];
  const url = () =>
    osa(
      'tell application "Google Chrome" to get URL of active tab of window id ' +
        id,
    );
  async function snap() {
    let d;
    for (let i = 0; i < 3; i++) {
      try {
        d = await ad("snapshot", ...args, "--compact");
        break;
      } catch {
        if (i === 2)
          throw Error(
            "无法读取 Chrome 窗口，请关闭残留的文件选择框并检查辅助功能权限",
          );
        await wait(800);
      }
    }
    const rows = [];
    function walk(t, tile) {
      const row = {
        role: t.role,
        text: t.name || t.value || t.description || "",
        value: t.value,
        ref: t.ref_id,
        disabled: t.states?.includes("disabled"),
        checked: t.states?.includes("checked"),
      };
      rows.push(row);
      if (row.role === "group" && row.text && row.ref) tile = row;
      if (
        tile &&
        row.role === "image" &&
        /生成的影片縮圖|生成的视频缩略图|generated video thumbnail/i.test(
          row.text,
        )
      )
        tile.videoThumbnail = true;
      for (const c of t.children || []) walk(c, tile);
    }
    walk(d.tree);
    return rows;
  }
  async function until(test, ms = 15000, message = "Flow 页面未就绪") {
    const end = Date.now() + ms;
    do {
      const r = await snap();
      const found = test(r);
      if (found) return found;
      await wait(650);
    } while (Date.now() < end);
    throw Error(message);
  }
  const find = (r, name, role) =>
    r.find(
      (x) =>
        x.ref &&
        (!role || x.role === role) &&
        !x.disabled &&
        (typeof name === "string" ? x.text === name : name.test(x.text)),
    );
  async function click(name, role, ms = 12000) {
    const x = await until(
      (r) => find(r, name, role),
      ms,
      "Flow 未找到可用控件 " + name,
    );
    if (project) await guard();
    await ad("click", x.ref);
    await wait(380);
  }
  async function guard() {
    if (
      (await osa(
        'tell application "Google Chrome" to get id of front window',
      )) !== String(id) ||
      !(await url()).startsWith("https://flow.google.com/project/") ||
      (project && (await url()).split(/[?#]/)[0] !== project.split(/[?#]/)[0])
    )
      throw Error("Flow 窗口已切换，操作已暂停");
  }
  async function key(combo) {
    await guard();
    await ad("press", ...args, combo);
    await wait(350);
  }
  async function paste(text) {
    await guard();
    const bin = path.resolve(import.meta.dirname, "../.data/studio/flow-paste");
    if (!fs.existsSync(bin))
      await run("swiftc", [
        path.join(import.meta.dirname, "flow-paste.swift"),
        "-o",
        bin,
      ]);
    await run(bin, [win, "text", text]);
  }
  async function upload(file) {
    if (!find(await snap(), "上傳媒體")) await click("在提示詞輸入框新增素材");
    await guard();
    const bin = path.resolve(
      import.meta.dirname,
      "../.data/studio/flow-picker",
    );
    const src = path.join(import.meta.dirname, "flow-picker.swift");
    if (
      !fs.existsSync(bin) ||
      fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs
    )
      await run("swiftc", [src, "-o", bin]);
    const trigger = await until((r) => find(r, "上傳媒體"));
    await guard();
    // The accessibility call may time out after macOS already opened the sheet.
    // Never click twice. The native helper checks the sheet before typing.
    await ad("click", trigger.ref).catch(() => {});
    await wait(400);
    try {
      await run(bin, [path.resolve(file)]);
    } catch (e) {
      const reason = e.stderr?.trim();
      throw Error(
        (reason && reason.length < 80 ? reason : "文件选择未完成") +
          "。请取消残留的文件框，再重新准备或定位素材。",
      );
    }
    await wait(750);
    if (find(await snap(), "关闭查找栏")) await click("关闭查找栏");
  }
  return {
    snap,
    url,
    until,
    click,
    find,
    key,
    paste,
    guard,
    upload,
    focus: () => ad("focus-window", "--headed", "--window-id", win),
  };
}
export async function attach(a, file, n, skipUpload = false) {
  await a.guard();
  if (!skipUpload) await a.upload(file);
  await wait(800);
  if (a.find(await a.snap(), "关闭查找栏")) await a.click("关闭查找栏");

  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    const rows = await a.snap();
    if (countInputs(rows) === n && named(rows, file, "group")) return;
    promptBlock(rows);
    if (busyUpload(rows)) {
      await wait(1800);
      continue;
    }
    if (
      named(rows, file, "statictext") &&
      a.find(rows, "新增至提示詞", "button")
    ) {
      await a.guard();
      await a.click("新增至提示詞", "button");
      await a.until(
        (r) =>
          r.filter((x) => x.role === "button" && x.text === "素材").length ===
          n,
        7000,
        "Flow 素材数量不符",
      );
      return;
    }

    await wait(1500);
  }
  throw Error("Flow 素材处理超时");
}
export function order(board) {
  const anchor = board.anchor >= 0 ? board.anchor : board.frames.length - 1;
  const all = board.frames.map((_, i) => i).filter((i) => i !== anchor);
  if (all.length <= 2) return [anchor, ...all];
  const chosen = [anchor];
  const distance = (i) =>
    Math.min(
      ...chosen.map((k) => Math.abs(board.frames[k].at - board.frames[i].at)),
    );
  while (chosen.length < 3) {
    all.sort((a, b) => distance(b) - distance(a));
    chosen.push(all.shift());
  }
  return chosen;
}
export function videoPrompt(board, revision, peaks = []) {
  const timing = peaks.length
    ? "原片下列时点附近有变化，按原视频核对节奏，不额外添加动作：" +
      peaks.map((e) => e.at + "秒" + e.label).join("、") +
      "。"
    : "";
  const frames = order(board)
    .map(
      (i, k) =>
        "图" +
        (k + 1) +
        "对应原片" +
        board.frames[i].at +
        "秒" +
        (k === 0 ? "（造型基准）" : ""),
    )
    .join("，");
  const text = board.direction?.plan || revision.text;
  return (
    "请直接编辑所附原视频，逐帧保留原片的镜头、构图、动作轨迹、肢体遮挡、面部朝向、细微表情、视线变化和原始节奏。全片统一为参考图中的角色造型，绝不要把静态图串成幻灯片。" +
    timing +
    (board.frames.length > 3
      ? "分镜动作提示：" +
        board.frames
          .map((f) => f.at + "秒" + String(f.action || "").slice(0, 60))
          .join("；") +
        "。"
      : "") +
    frames +
    "。参考图只决定身份、五官、发型和服饰。姿态与取景冲突时严格服从原视频。保持时长、画幅、环境、光照，不添加字幕、音乐或额外动作。以下为已确认的美术方案（其中第几张指原时间顺序，忽略静态图返工描述，执行整段视频编辑）：" +
    text.slice(0, 1800)
  );
}
export async function settings(a, base) {
  if (
    !(await a.snap()).some((x) => x.role === "radiobutton" && x.text === "720p")
  )
    await a.click("設定觸發條件");
  const rows = await a.snap();
  const price = checkSettings(rows, base);
  await a.click("設定觸發條件");
  return price;
}

// Flow can display whole seconds. Downloaded media is checked separately via ffprobe.
export function checkSettings(rows, base) {
  const ratio = base.height > base.width ? "9:16" : "16:9";
  const expected = [
    ["影片", "视频模式"],
    ["素材", "素材编辑模式"],
    [ratio, "画幅 " + ratio],
    ["720p", "720p 分辨率"],
    ["x 1", "仅生成 1 条"],
  ];
  const missing = expected
    .filter(([name]) => !rows.some((x) => x.text === name && x.checked))
    .map(([, label]) => label);
  const seconds = rows
    .map((x) =>
      String(x.text).match(/根據素材決定時間長度\s*·\s*(\d+(?:\.\d+)?)\s*秒/),
    )
    .find(Boolean);
  const duration = Number(seconds?.[1]);
  if (!Number.isFinite(base.duration) || base.duration <= 0)
    missing.push("原片时长");
  else if (!Number.isFinite(duration) || duration <= 0)
    missing.push("Flow 素材时长");
  else if (Math.abs(duration - base.duration) > 1)
    throw Error(
      `原片 ${base.duration.toFixed(3)} 秒，Flow 显示 ${duration} 秒，时长相差超过 1 秒。请核对参考视频，未提交。`,
    );
  const prices = rows.filter(
    (x) => x.role === "link" && /^\d+\s*[點点]$/.test(x.text),
  );
  if (prices.length !== 1) missing.push("Flow 预计点数");
  if (missing.length)
    throw Error(
      "未确认以下设置：" +
        missing.join("、") +
        "。请在 Flow 核对后继续，未提交。",
    );
  return parseInt(prices[0].text, 10);
}
export function budget(value = 45) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 9999)
    throw Error("单次上限应为 1 至 9999 的整数");
  return value;
}
export async function submit(a, prompt, base, save, limit = 45) {
  await a.guard();
  const price = await settings(a, base);
  save({ price });
  if (price > budget(limit))
    throw Error(
      "Flow 预计使用 " +
        price +
        " 点，超过本次上限 " +
        limit +
        " 点，未提交。可调整上限后继续。",
    );
  const field = /你想製作什麼內容|說明目標/;
  const box = a.find(await a.snap(), field, "textfield");
  if (!box) throw Error("找不到 Flow 提示框");
  if (!String(box.value || "").trim()) {
    await a.guard();
    await a.focus();
    const { x, y, height } = (await ad("get", box.ref, "--property", "bounds"))
      .value;
    await ad(
      "mouse-click",
      "--headed",
      "--xy",
      Math.round(x + 30) + "," + Math.round(y + height / 2),
    );
    await wait(300);
    await a.paste(prompt);
  }
  const r = await a.snap();
  if (
    !r.some((x) => [x.value, x.text].some((s) => String(s).includes(prompt))) ||
    r.filter((x) => x.role === "button" && x.text === "素材").length !== 4 ||
    !a.find(r, "開始生成")
  )
    throw Error("无法确认提示词或四项素材，未提交");
  await a.guard();
  save({
    submitted: Date.now(),
    price,
    status: "rendering",
    message: "Flow 已接收制作指令，等待成片",
  });
  await a.click("開始生成", "button", 1000);
}
export async function configure(a, base, existing = false) {
  if (!existing) await a.click("新增專案", "button", 25000);
  await a.until(
    (r) => a.find(r, "在提示詞輸入框新增素材"),
    30000,
    "请检查 Google Flow 登录或页面布局",
  );
  if (
    a.find(await a.snap(), "使用側邊面板") == null &&
    a.find(await a.snap(), "開啟工作階段記錄")
  )
    await a.click("關閉", "button");
  const agent = a.find(await a.snap(), "Flow 代理");
  if (agent?.checked || !a.find(await a.snap(), "設定觸發條件"))
    await a.click("Flow 代理");
  await a.click("設定觸發條件");
  for (const name of [
    "影片",
    "素材",
    base.height > base.width ? "9:16" : "16:9",
    "720p",
    "x 1",
  ]) {
    if (!a.find(await a.snap(), name, "radiobutton")?.checked)
      await a.click(name, "radiobutton");
  }
  await a.click("設定觸發條件");
}
