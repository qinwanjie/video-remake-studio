import { restoreInputs } from "./flow-handoff.mjs";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
  ui,
  budget,
  configure,
  attach,
  order,
  videoPrompt,
  run,
  createWindow,
  submit,
} from "./flow-ui.mjs";
let active;
const read = (p) => JSON.parse(fs.readFileSync(p));
export function flowState(dir) {
  const p = dir + "/flow.json";
  if (!fs.existsSync(p)) return null;
  const { prompt, window, ...s } = read(p);
  s.materialReady =
    fs.existsSync(dir + "/flow-" + s.id + "/input.mp4") &&
    (s.materialReady || !!s.url);
  s.canContinue =
    !!window && !!s.materialReady && !s.submitted && s.status !== "done";
  if (s.id !== active && !["done", "error", "paused"].includes(s.status))
    return {
      ...s,
      status: "paused",
      message: "制作服务中断，已暂停，不会重复提交",
    };
  return s;
}
export async function focusFlow(dir, id) {
  const task = read(dir + "/flow.json");
  if (!id || task.id !== id || !task.window || active)
    throw Error("当前窗口无法接管，请刷新进度");
  const a = ui(task.window, task.url);
  try {
    await a.focus();
    await wait(450);
    if (task.url) await a.guard();
  } catch {
    throw Error("请在原 Chrome 窗口切回对应 Flow 标签页");
  }
}
export function startFlow(dir, b, base, data, importVideo) {
  if (!b.confirmed || b.version !== data.version || b.seq !== data.seq)
    throw Error("请刷新并核对已确认版本");
  if (active) throw Error("已有 Flow 任务正在执行");
  if (
    base.duration > 15 ||
    Math.min(base.width, base.height) / Math.max(base.width, base.height) < 0.54
  )
    throw Error(
      "当前自动模式适用于 15 秒以内的横竖屏视频，其他请使用分段制作包",
    );
  const latest = flowState(dir);
  const old = latest?.seq === b.seq && latest?.version === b.version;
  if (old && latest.submitted && data.resume !== true)
    throw Error("本版已提交，避免重复消费，请查看原任务");
  if (data.resume && (!old || !latest.submitted || latest.status === "done"))
    throw Error("没有可继续的任务");
  const reconnect = ["continue", "retry", "collect"].includes(data.action);
  if (old && latest.canContinue && !reconnect && data.action !== "restart")
    throw Error("有可接续的任务，请刷新后选择继续或重新准备");
  if (
    (reconnect || data.action === "restart") &&
    (!old ||
      !latest.canContinue ||
      data.id !== latest.id ||
      data.updated !== latest.updated ||
      data.resume)
  )
    throw Error("进度已变化，请刷新后再继续");
  if (data.action === "collect" && !latest?.url)
    throw Error("未找到原 Flow 项目");
  const task =
    data.resume || reconnect
      ? read(dir + "/flow.json")
      : {
          limit: budget(data.limit),
          references: order(b).map((i) => i + 1),
          id: randomUUID(),
          version: b.version,
          seq: b.seq,
          created: Date.now(),
        };
  if (reconnect) {
    if (data.action === "collect") task.submitted = Date.now();
    else task.limit = budget(data.limit ?? task.limit);
  }
  const folder = dir + "/flow-" + task.id;
  fs.mkdirSync(folder, { recursive: true });
  if (!reconnect && !data.resume)
    fs.writeFileSync(folder + "/board.json", JSON.stringify(b));
  active = task.id;
  function save(v) {
    Object.assign(task, v, { updated: Date.now() });
    for (const p of [folder + "/run.json", dir + "/flow.json"]) {
      fs.writeFileSync(p + ".tmp", JSON.stringify(task));
      fs.renameSync(p + ".tmp", p);
    }
  }
  save({
    status: "preparing",
    message: task.submitted
      ? "正在连接原项目，不会重新生成"
      : reconnect
        ? "正在接回原窗口，核对素材进度"
        : "准备原片和定妆图",
  });
  async function work() {
    let a;
    if (
      (reconnect || data.resume) &&
      !(task.submitted && fs.existsSync(folder + "/render.mp4"))
    ) {
      a = ui(task.window, task.url);
      try {
        await a.focus();
        await wait(450);
        if (task.url) await a.guard();
      } catch {
        if (!task.submitted || !task.url)
          throw Error("未能接回原窗口。请在原 Chrome 窗口切回本次 Flow 项目");
        save({ message: "正在重新打开已提交的 Flow 项目，仅取回成片" });
        const window = await createWindow(task.url.split(/[?#]/)[0]);
        a = ui(window, task.url);
        await a.guard();
        save({ window });
      }
    }
    if (!task.submitted) {
      const movie = folder + "/input.mp4";
      if (!reconnect) {
        await run("ffmpeg", [
          "-nostdin",
          "-v",
          "error",
          "-i",
          dir + "/original",
          "-an",
          "-c:v",
          "libx264",
          "-crf",
          "16",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          movie,
        ]);
        save({
          materialReady: true,
          message: "静音原片已就绪，正在打开 Chrome",
        });
        const window = await createWindow();
        a = ui(window);
        save({ window, message: "正在配置 Google Flow" });
      }
      if (!task.url) {
        const current = await a.url();
        if (!current.startsWith("https://flow.google.com/"))
          throw Error("请先在原窗口登录 Flow，再回到工作台继续。");
        await configure(
          a,
          base,
          current.startsWith("https://flow.google.com/project/"),
        );
        const url = await a.url();
        if (!/^https:\/\/flow.google.com\/project\/[a-f0-9-]+/.test(url))
          throw Error("未能建立独立 Flow 项目");
        const prompt = videoPrompt(
          b,
          read(dir + "/revisions.json")[b.version - 1],
          fs.existsSync(dir + "/adaptive.json")
            ? read(dir + "/adaptive.json").peaks
            : [],
        );
        save({ url, prompt, completed: 0 });
        a = ui(task.window, url);
      }
      const indices = task.references?.map((n) => n - 1) ?? order(b);
      const files = [
        movie,
        ...indices.map((i) => {
          const f = b.frames[i];
          return dir + "/" + f.images[f.selected].file;
        }),
      ];
      let count = task.completed ?? 0,
        skip = false;
      if (reconnect && latest.url) {
        ({ count, skip } = await restoreInputs(
          a,
          files,
          count,
          data.action === "retry",
        ));
        save({ completed: count });
      }
      for (let i = count; i < files.length; i++) {
        const step =
          i === 0
            ? "静音原片"
            : "确认图 " + i + " / 3（第 " + (indices[i - 1] + 1) + " 张）";
        save({
          step,
          status: "upload",
          message: (skip ? "正在接续" : "正在自动添加") + step,
        });
        await attach(a, files[i], i + 1, skip);
        skip = false;
        save({ completed: i + 1 });
      }
      save({ step: "提交前检查", message: "正在核对素材、提示词和点数" });
      await submit(a, task.prompt, base, save, task.limit);
    }
    const { collect } = await import("./flow-collect.mjs");
    const video = await collect(a, task, folder, save);
    save({ status: "mux", message: "核对画幅、时长并合回原声" });
    const output = folder + "/result.mp4";
    const info = JSON.parse(
      await run("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,duration",
        "-of",
        "json",
        video,
      ]),
    ).streams[0];
    if (
      !info ||
      !Number(info.duration) ||
      Math.abs(info.duration - base.duration) > 0.55 ||
      Math.abs(info.width / info.height / (base.width / base.height) - 1) > 0.03
    )
      throw Error("下载结果的时长或比例异常，请查看 Flow 项目");
    await run("ffmpeg", [
      "-y",
      "-nostdin",
      "-loglevel",
      "error",
      "-i",
      video,
      "-i",
      dir + "/original",
      "-map",
      "0:v:0",
      "-map",
      "1:a:0?",
      "-vf",
      "tpad=stop_mode=clone:stop_duration=0.55",
      "-t",
      String(base.duration),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      output,
    ]);
    const child = importVideo(output, task);
    save({
      child,
      status: "done",
      message: "视频已导入，正在进行同步分析",
      info,
    });
  }
  work()
    .catch((e) =>
      save({
        status: task.window && !task.submitted ? "paused" : "error",
        message:
          (e.message.includes("Command failed")
            ? "自动操作中断，请检查 Chrome 窗口和辅助功能权限"
            : e.message.slice(0, 140)) +
          (task.submitted ? "。已锁定原任务，不会再次提交。" : ""),
      }),
    )
    .finally(() => {
      active = null;
    });
  return flowState(dir);
}
