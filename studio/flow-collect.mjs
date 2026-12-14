import { setTimeout as wait } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { run, ad } from "./flow-ui.mjs";
// A job placeholder appears before either the percentage or the playable tile.
export function readyTile(rows, refs, prompt) {
  const tiles = rows.filter((x) => x.role === "group" && x.ref && x.text);
  const sources = new Set(["input", ...refs]);
  if (![...sources].every((name) => tiles.some((x) => x.text === name))) return;
  const first = tiles.findIndex((x) => sources.has(x.text));
  const result = tiles[first - 1];
  if (
    result?.videoThumbnail &&
    !result.disabled &&
    result.text !== prompt &&
    !sources.has(result.text)
  )
    return result;
}
export async function collect(a, task, folder, save) {
  const copy = folder + "/render.mp4";
  if (fs.existsSync(copy)) return copy;
  const downloads = process.env.HOME + "/Downloads";
  const stop = Date.now() + 20 * 60 * 1000;
  const guard = async () => {
    if ((await a.url()).split("?")[0] !== task.url.split("?")[0])
      throw Error("请重新打开对应 Flow 项目");
  };
  const board = JSON.parse(fs.readFileSync(folder + "/board.json"));
  const refs = (task.references || board.frames.map((_, i) => i + 1)).map(
    (n) => {
      const f = board.frames[n - 1];
      return f.images[f.selected].file;
    },
  );
  let candidate,
    misses = 0;
  save({ status: "rendering", message: "已连接原任务，等待 Flow 成片可下载" });
  while (Date.now() < stop) {
    await guard();
    const rows = await a.snap();
    const progress = rows.find((x) => /^\d+%$/.test(x.text));
    if (progress) {
      candidate = undefined;
      if (progress.text !== task.percent)
        save({
          status: "rendering",
          percent: progress.text,
          message: "Flow 正在编辑原视频 · " + progress.text,
        });
      await wait(4500);
      continue;
    }
    if (rows.some((x) => /生成失敗|生成失败|無法生成/.test(x.text)))
      throw Error("Flow 未生成成功，请查看项目提示");

    const result = readyTile(rows, refs, task.prompt);
    if (!result || candidate !== result.text) {
      candidate = result?.text;
      await wait(2500);
      continue;
    }
    save({
      status: "download",
      message: "正在下载 Flow 原始画质成片",
      tile: result.text,
    });
    await a.focus();
    await a.guard();
    const before = new Set(fs.readdirSync(downloads));
    if (!a.find(rows, /^720p 原始/, "menuitem")) {
      if (!a.find(rows, "下載", "menuitem")) {
        const { x, y, width, height } = (
          await ad("get", result.ref, "--property", "bounds")
        ).value;
        if (width < 50 || height < 50 || width > 600 || height > 650)
          throw Error("未能定位输出视频");
        await ad(
          "mouse-click",
          "--headed",
          "--xy",
          Math.round(x + width / 2) + "," + Math.round(y + height / 2),
          "--button",
          "right",
        );
      }
      try {
        await a.click("下載", "menuitem", 5000);
      } catch (e) {
        await a.guard();
        if (++misses >= 4)
          throw Error(
            "已识别成片，但下载菜单尚不可用。请保留原窗口并继续取回。",
          );
        save({
          status: "rendering",
          message: "正在等待 Flow 开放下载，稍后自动重试",
        });
        candidate = undefined;
        await wait(4000);
        continue;
      }
    }
    await a.click(/^720p 原始/, "menuitem");
    for (let j = 0; j < 150; j++) {
      await wait(1000);
      const files = fs
        .readdirSync(downloads)
        .filter((x) => !before.has(x) && /\.mp4$/i.test(x));
      if (files.length > 1)
        throw Error("检测到多个同时下载的视频，无法确认成片");
      if (files.length === 1) {
        const f = path.join(downloads, files[0]);
        const stem = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        const prefix = stem(result.text).slice(0, 14);
        if (!prefix || !stem(files[0]).startsWith(prefix))
          throw Error("下载文件与本次 Flow 标题不匹配，请手动核对");
        if (!fs.lstatSync(f).isFile()) continue;
        fs.copyFileSync(f, copy + ".part");
        fs.renameSync(copy + ".part", copy);
        return copy;
      }
    }
    throw Error("未在默认下载目录发现成片");
  }
  throw Error("等待 Flow 超时，请检查项目");
}
