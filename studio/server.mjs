import { saveReference } from "./reference.mjs";
import { board, change, still, submitBoard, targets } from "./frames.mjs";
import { flowState, startFlow, focusFlow } from "./flow.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { direct } from "./director.mjs";
import { download } from "./omniget.mjs";
const run = promisify(execFile),
  root = path.resolve(import.meta.dirname, ".."),
  store = root + "/.data/studio",
  jobs = store + "/jobs/",
  python = store + "/env/bin/python",
  port = Number(process.env.STUDIO_PORT || 5187);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("STUDIO_PORT 应为 1024 到 65535 之间的整数");
process.env.PATH =
  store + "/env/bin:" + process.env.HOME + "/.local/bin:" + process.env.PATH;
process.umask(0o077);
fs.mkdirSync(jobs, { recursive: true });
const json = (p, d = null) =>
  fs.existsSync(p) ? JSON.parse(fs.readFileSync(p)) : d;
function save(p, d) {
  fs.writeFileSync(p + ".tmp", JSON.stringify(d));
  fs.renameSync(p + ".tmp", p);
}
function directorResult(dir) {
  try {
    return json(dir + "/director/result.json");
  } catch {
    return null;
  }
}
const meta = (id) => json(jobs + id + "/job.json");
function update(id, x) {
  save(jobs + id + "/job.json", { ...meta(id), ...x });
}
function urlFrom(s) {
  const url = new URL(
    s.match(/https?:\/\/[^\s<>"'，。；]+/u)?.[0] || "about:blank",
  );
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !/(^|\.)(douyin\.com|iesdouyin\.com|bilibili\.com|b23\.tv|youtube\.com|youtu\.be|tiktok\.com|xiaohongshu\.com|xhslink\.com|instagram\.com)$/i.test(
      url.hostname,
    )
  )
    throw Error("请粘贴支持的平台 HTTPS 公开链接，或导入本地文件");
  return url;
}
let queue = Promise.resolve();
function enqueue(id) {
  const dir = jobs + id,
    j = meta(id);
  update(id, { status: "queue", error: null });
  queue = queue.then(async () => {
    try {
      update(id, { status: "busy" });
      if (!fs.existsSync(dir + "/original")) {
        save(dir + "/progress.json", {
          title: "OmniGet 正在解析并下载视频",
          percent: 3,
        });
        update(id, {
          ...(await download(urlFrom(j.url), dir)),
        });
      }
      for (const [file, out] of [
        ["analyze", "base"],
        ["motion", "motion"],
        ...(j.full ? [["adaptive", "adaptive"]] : []),
      ]) {
        if (fs.existsSync(dir + "/" + out + ".json")) continue;
        if (file === "adaptive")
          save(dir + "/progress.json", {
            percent: 94,
            title: "按动作、表情与切镜加密抽帧",
          });
        try {
          await run(
            python,
            [
              root + "/studio/" + file + ".py",
              dir,
              ...(file === "motion" && j.full ? ["60"] : []),
            ],
            { timeout: 1800000, maxBuffer: 16 * 1024 * 1024 },
          );
        } catch (e) {
          fs.writeFileSync(dir + "/failure.log", String(e));
          throw Error(
            /3 分钟/.test(e.stderr)
              ? "请使用 3 分钟内的片段"
              : file === "analyze"
                ? "视频解码或提取失败，请检查文件"
                : file === "adaptive"
                  ? "自适应抽帧中断，可重试"
                  : "动作分析中断，可重试",
          );
        }
      }
      if (!j.parent && j.ai && !directorResult(dir)) {
        save(dir + "/progress.json", {
          title: "Codex 正在整理情节与改编方案",
          percent: 97,
        });
        try {
          const a = await direct(dir, j.idea);
          if (!a.title) throw Error();
          update(id, { title: a.title, aiError: null });
        } catch {
          update(id, { aiError: "编导分析暂未取得，已保留本地数据" });
        }
      }
      update(id, { status: "ready" });
    } catch (e) {
      update(id, { status: "error", error: e.message.slice(0, 160) });
    }
  });
}
for (const id of fs.readdirSync(jobs))
  if (["queue", "busy"].includes(meta(id)?.status)) enqueue(id);
function view(id) {
  const j = meta(id),
    dir = jobs + id;
  return {
    ...j,
    board:
      j?.status === "ready" && !j.parent
        ? board(dir, json(dir + "/base.json"), directorResult(dir))
        : null,
    suggestedFrames:
      j?.status === "ready" && !j.parent
        ? targets(json(dir + "/base.json")).count
        : null,
    flow: flowState(dir),
    adaptive: json(dir + "/adaptive.json"),
    progress: json(dir + "/progress.json"),
    aiResult: directorResult(dir),
    revisions: json(dir + "/revisions.json", []),
    base: json(dir + "/base.json"),
    children: (j.versions || []).map((k) => ({
      ...meta(k),
      base: json(jobs + k + "/base.json"),
      adaptive: json(jobs + k + "/adaptive.json"),
      progress: json(jobs + k + "/progress.json"),
    })),
  };
}
function file(req, res, p) {
  const size = fs.statSync(p).size,
    match = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = match ? +match[1] : 0,
    end = Math.min(match?.[2] ? +match[2] : size - 1, size - 1);
  if (start > end) {
    res.writeHead(416);
    return res.end();
  }
  const type =
    {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css",
      ".js": "text/javascript",
      ".png": "image/png",
      ".webp": "image/webp",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".mp4": "video/mp4",
      ".json": "application/json",
    }[path.extname(p)] || "application/octet-stream";
  res.writeHead(match ? 206 : 200, {
    "Content-Type": type,
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
    ...(match ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  });
  const stream = fs.createReadStream(p, { start, end });
  res.on("close", () => stream.destroy());
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}
http
  .createServer(async (req, res) => {
    const send = (val, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(val));
    };
    try {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (
        !["localhost:" + port, "127.0.0.1:" + port].includes(
          req.headers.host,
        ) ||
        (req.headers.origin &&
          req.headers.origin !== "http://" + req.headers.host)
      )
        return send({}, 403);
      const u = new URL(req.url, "http://localhost"),
        route = u.pathname;
      if (["/", "/app.js", "/style.css"].includes(route))
        return file(
          req,
          res,
          import.meta.dirname + (route === "/" ? "/index.html" : route),
        );
      const [, op, id, name] = route.split("/");
      if (id && !/^[0-9a-z-]+$/.test(id)) return send({}, 404);
      if (op === "media" && id && /^still-\d+\.jpg$/.test(name))
        return file(
          req,
          res,
          await still(jobs + id, Number(name.slice(6, -4))),
        );
      if (
        op === "media" &&
        /^(flow-\d+-\d+\.zip|art-[a-f0-9-]+\.(png|jpg|jpeg|webp)|role-[a-f0-9-]+[.](png|webp|jpg)|preview\.mp4|original|shot\d+\.jpg|motion\.json|landmarks\.ndjson|base\.json|mask-[\w-]+\.jpg|frame-\d+\.jpg)$/.test(
          name,
        )
      )
        return file(req, res, jobs + id + "/" + name);
      if (req.method === "GET" && op === "jobs")
        return send(
          id
            ? view(id)
            : fs
                .readdirSync(jobs)
                .map(meta)
                .filter((j) => j && !j.parent)
                .sort((a, b) => b.created - a.created),
        );
      if (req.method !== "POST" || req.headers["x-studio"] !== "1")
        return send({}, 403);
      const j = id && meta(id);
      if (op === "ref" && j) return send(await saveReference(req, jobs + id));
      if (op === "upload") {
        const size = Number(req.headers["content-length"]);
        if (!(size > 0 && size < 420000000))
          throw Error("请导入小于 400 MB 的视频");
        if (id && !j) throw Error("未找到原片");
        const k = randomUUID(),
          dir = jobs + k;
        fs.mkdirSync(dir);
        await pipeline(req, fs.createWriteStream(dir + "/original"));
        update(k, {
          id: k,
          created: Date.now(),
          parent: id,
          title: u.searchParams.get("name")?.slice(0, 100) || "本地视频",
          idea: u.searchParams.get("idea") || "",
          ai: !id && u.searchParams.has("ai"),
          full: !!id || u.searchParams.get("full") !== "0",
        });
        if (id) update(id, { versions: [...(meta(id).versions || []), k] });
        enqueue(k);
        return send({ id: id || k });
      }
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 24000) throw Error("输入过长");
      }
      const b = JSON.parse(raw || "{}");
      if (op === "create") {
        const url = urlFrom(b.url),
          k = randomUUID();
        fs.mkdirSync(jobs + k);
        update(k, {
          id: k,
          created: Date.now(),
          url: url.href,
          title: url.hostname,
          idea: b.idea || "",
          ai: !!b.ai,
          full: b.full !== false,
        });
        enqueue(k);
        return send({ id: k });
      }
      if (!j) throw Error("任务不存在");
      if (op === "retry" && !["queue", "busy"].includes(j.status)) {
        if (b.ai) update(id, { ai: true });
        enqueue(id);
        return send({ id });
      }
      if (op === "accept" && j.parent && j.status === "ready") {
        update(id, { accepted: b.accepted ? Date.now() : null });
        return send({ accepted: meta(id).accepted });
      }
      if (op === "focus-flow") {
        await focusFlow(jobs + id, b.id);
        return send({ ok: true });
      }
      if (op === "reveal-flow") {
        const task = flowState(jobs + id);
        if (
          !task?.materialReady ||
          task.id !== b.id ||
          !/^[a-f0-9-]{36}$/.test(task.id)
        )
          throw Error("本次静音原片还未就绪");
        await run("/usr/bin/open", [
          "-R",
          jobs + id + "/flow-" + task.id + "/input.mp4",
        ]);
        return send({ ok: true });
      }
      if (op === "flow") {
        if (j.parent || j.status !== "ready") throw Error("请先完成原片分析");
        const dir = jobs + id,
          base = json(dir + "/base.json");
        return send(
          startFlow(
            dir,
            board(dir, base, directorResult(dir)),
            base,
            b,
            (output, task) => {
              const k = randomUUID(),
                target = jobs + k;
              fs.mkdirSync(target);
              fs.copyFileSync(output, target + "/original");
              update(k, {
                id: k,
                created: Date.now(),
                parent: id,
                title: "Flow · 方案 v" + task.version,
                flowId: task.id,
                full: true,
              });
              update(id, { versions: [...(meta(id).versions || []), k] });
              enqueue(k);
              return k;
            },
          ),
        );
      }
      if (op === "board") {
        if (j.status !== "ready" || j.parent) throw Error("请等待拆解完成");
        return send(
          await submitBoard(
            jobs + id,
            b,
            json(jobs + id + "/base.json"),
            directorResult(jobs + id),
          ),
        );
      }
      if (op === "approve") {
        const p = jobs + id + "/revisions.json",
          hist = json(p, []);
        if (hist.length !== b.version)
          throw Error("方案已更新，请刷新后再操作");
        if (!b.text?.trim()) throw Error("请先填写制作方案");
        const refs = b.refs || [];
        if (
          !Array.isArray(refs) ||
          refs.length > 3 ||
          refs.some(
            (x) =>
              !/^role-[a-f0-9-]+[.](png|webp|jpg)$/.test(x) ||
              !fs.existsSync(jobs + id + "/" + x),
          )
        )
          throw Error("角色图不可用");
        const provider = ["nano", "codex", "manual"].includes(b.provider)
          ? b.provider
          : "manual";
        hist.push({ text: b.text, time: Date.now(), refs, provider });
        save(p, hist);
        if (provider !== "manual")
          change(
            jobs + id,
            {
              op: "generate",
              index: -1,
              seq: 0,
              version: hist.length,
              provider,
            },
            json(jobs + id + "/base.json"),
            directorResult(jobs + id),
          );
        return send(view(id));
      }
      if (op === "pack") {
        const n = json(jobs + id + "/revisions.json", []).length;
        if (!n || b.version !== n) throw Error("请先保存最新方案");
        const state = board(
          jobs + id,
          json(jobs + id + "/base.json"),
          directorResult(jobs + id),
        );
        if (!state.confirmed || state.seq !== b.seq)
          throw Error("请先确认本版关键帧");
        const file = "flow-" + n + "-" + state.seq + ".zip";
        fs.writeFileSync(
          jobs + id + "/approved-" + n + "-" + state.seq + ".json",
          JSON.stringify(state),
        );
        if (!fs.existsSync(jobs + id + "/" + file))
          await run(
            python,
            [root + "/studio/pack.py", jobs + id, String(n), String(state.seq)],
            {
              timeout: 300000,
            },
          ).catch(() => {
            throw Error("打包失败，请下载原片和指令");
          });
        return send({ url: "/media/" + id + "/" + file });
      }
      if (
        op === "mask" &&
        [b.x, b.y, b.t].every(Number.isFinite) &&
        b.x >= 0 &&
        b.x <= 1 &&
        b.y >= 0 &&
        b.y <= 1 &&
        b.t >= 0
      ) {
        if (!fs.existsSync(store + "/models/sam2.1_hiera_tiny.pt"))
          throw Error("选区分割需另装 SAM 2.1 和模型，详见 README.md");
        const dest = "mask-" + randomUUID() + ".jpg";
        await run(
          python,
          [
            root + "/studio/mask.py",
            jobs + id,
            ...[b.t, b.x, b.y].map(String),
            dest,
          ],
          { timeout: 90000 },
        ).catch(() => {
          throw Error("当前帧分割失败，请换一个时间点");
        });
        return send({ path: "/media/" + id + "/" + dest });
      }
      send({}, 404);
    } catch (e) {
      send({ error: e.code ? "文件暂不可用" : e.message }, 400);
    }
  })
  .listen(port, "127.0.0.1", () => console.log("http://127.0.0.1:" + port));
