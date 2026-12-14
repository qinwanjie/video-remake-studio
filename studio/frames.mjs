import { distribute, references, inspect, inspectSet } from "./feedback.mjs";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { artwork, storeImages } from "./artwork.mjs";
const exec = promisify(execFile);
const active = new Set();
const read = (p, d) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p)) : d);
export function targets(base) {
  const shots = [];
  let start = 0;
  for (const shot of base.shots || []) {
    if (
      !Number.isFinite(shot.end) ||
      shot.end > base.duration + 0.01 ||
      shot.end - start < 0.55
    )
      continue;
    shots.push({ start, end: Math.min(shot.end, base.duration) });
    start = shot.end;
  }
  if (shots.length) shots.at(-1).end = base.duration;
  return {
    shots,
    count: Math.min(9, Math.max(3, Math.ceil(base.duration / 5), shots.length)),
  };
}
export function shortlist(base, ai) {
  const d = base.duration,
    beats = (ai?.beats || []).filter(
      (b) => Number.isFinite(b.at) && b.at >= 0 && b.at < d,
    );
  const { shots, count } = targets(base);
  if (count > 3 || shots.length >= 3) {
    // Prefer a distinct shot before filling long gaps within a shot.
    const spans =
      shots.length <= count
        ? [...shots]
        : Array.from(
            { length: count },
            (_, i) => shots[Math.round((i * (shots.length - 1)) / (count - 1))],
          );
    if (!spans.length) spans.push({ start: 0, end: d });
    while (spans.length < count) {
      const big = spans.reduce((x, y) =>
        x.end - x.start >= y.end - y.start ? x : y,
      );
      const mid = (big.start + big.end) / 2;
      spans.splice(
        spans.indexOf(big),
        1,
        { start: big.start, end: mid },
        { start: mid, end: big.end },
      );
    }
    return spans.map(({ start, end }, i) => {
      const mid = (start + end) / 2,
        margin = (end - start) * 0.12;
      // In rapid-cut groups use a real shot interior instead of a cut.
      const inside = (base.shots || [])
        .filter((s) => s.start >= start && s.end <= end + 0.001)
        .sort(
          (a, b) =>
            Math.abs((a.end + a.start) / 2 - mid) -
            Math.abs((b.end + b.start) / 2 - mid),
        )[0];
      const center = inside ? (inside.start + inside.end) / 2 : mid;
      const beat = beats
        .filter((b) => b.at >= start + margin && b.at <= end - margin)
        .sort((a, b) => Math.abs(a.at - mid) - Math.abs(b.at - mid))[0];
      return {
        at: Math.round((beat?.at ?? center) * 1000) / 1000,
        label:
          i === 0 ? "开场构图" : i === count - 1 ? "收尾表情" : "镜头与动作",
        action: beat?.action || "保持人物位置、景别和运镜关系",
        lock: beat?.lock || "",
      };
    });
  }
  const times = [0.09, 0.58, 0.91];
  const chosen = [];
  for (const [i, q] of times.entries()) {
    const available = beats.filter((b) =>
      chosen.every((c) => Math.abs(c.at - b.at) > d * 0.12),
    );
    const b = available.sort(
      (a, b) => Math.abs(a.at - q * d) - Math.abs(b.at - q * d),
    )[0];
    const at = b && Math.abs(b.at - q * d) < 0.2 * d ? b.at : q * d;
    chosen.push({
      at: Math.round(at * 1000) / 1000,
      label: ["开场构图", "核心动作", "收尾表情"][i],
      action: at === b?.at ? b.action : "保持人物位置、景别和运镜关系",
      lock: at === b?.at ? b.lock : "",
    });
  }
  return chosen.sort((a, b) => a.at - b.at);
}
function current(dir) {
  return read(dir + "/revisions.json", []);
}
function file(dir, n) {
  return dir + "/board-" + n + ".json";
}
function write(dir, b) {
  const p = file(dir, b.version);
  b.seq++;
  fs.writeFileSync(p + ".tmp", JSON.stringify(b));
  fs.renameSync(p + ".tmp", p);
}
const selectedImage = (f) => f?.images[f.selected ?? f.images.length - 1];

function normalizeSelection(f) {
  // Old picks appended another record pointing at exactly the same file.
  const current = selectedImage(f)?.file;
  const seen = new Set();
  f.images = f.images.filter((image, index) => {
    if (seen.has(image.file)) {
      (f.legacyPicks ??= []).push({ index, ...image });
      return false;
    }
    seen.add(image.file);
    return true;
  });
  f.selected = f.images.findIndex((image) => image.file === current);
}
export function board(dir, base, ai, n = current(dir).length) {
  const saved = read(file(dir, n), null);
  if (!saved)
    return {
      version: n,
      seq: 0,
      frames: shortlist(base, ai).map((s) => ({
        ...s,
        images: [],
        selected: -1,
      })),
    };
  for (const f of saved.frames) {
    normalizeSelection(f);
    if (f.busy && !active.has(f.busy)) {
      delete f.busy;
      f.error = "上次出图中断，请重试";
    }
  }
  if (saved.checking && !active.has(saved.checking)) delete saved.checking;
  return saved;
}
export async function still(dir, ms) {
  const d = read(dir + "/base.json").duration;
  if (!Number.isInteger(ms) || ms < 0 || ms >= 1000 * d)
    throw Error("时间超出原片");
  const p = dir + "/still-" + ms + ".jpg";
  if (!fs.existsSync(p)) {
    const tmp = p + "." + randomUUID() + ".jpg";
    await exec(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-ss",
        String(ms / 1000),
        "-i",
        dir + "/original",
        "-frames:v",
        "1",
        "-q:v",
        "2",
        tmp,
      ],
      { timeout: 30000 },
    );
    if (!fs.existsSync(tmp)) throw Error("无法截取这一帧，请稍微往前移动");
    fs.renameSync(tmp, p);
  }
  return p;
}
async function make(dir, n, i, token, revision, snapshot) {
  const frame = snapshot.frames[i];
  let image, error;
  try {
    const source = await still(dir, Math.round(frame.at * 1000));
    const direction = snapshot.direction ?? frame.direction;
    const anchor = snapshot.anchor;
    const model =
      anchor >= 0 && anchor !== i
        ? selectedImage(snapshot.frames[anchor])
        : null;
    const refs = direction
      ? references(dir, direction)
      : revision.refs.map((x) => path.join(dir, x));
    const previous = selectedImage(frame);
    const guide = selectedImage(
      snapshot.frames.find((f, k) => k !== i && f.approved),
    );
    const example =
      previous ||
      guide ||
      selectedImage(
        snapshot.frames.findLast((f, k) => k !== i && f.images.length),
      );
    if (example) refs.push(path.join(dir, example.file));
    const { width, height } = read(dir + "/base.json");
    const ratio =
      height / width > 1.76 && height / width < 1.79
        ? "竖幅 9:16"
        : width + "×" + height;
    const prompt =
      direction && previous
        ? `必须输出单张全幅${ratio}，与图1完全相同画幅，不要方图、留边、文字或拼贴。图1是原片，唯一的取景、姿态、视线、光线参考。图2是用户选中的旧样图，用它保留真人身份与质感，需明显修改下列指定区域，绝不照抄旧造型。图3起如有参考图只提取角色设计，禁止照搬参考图比例及姿态。按以下分镜要求直接出图：
${frame.note}
统一方案：${direction.plan}
严格保持图1比例 ${ratio}。`
        : `生成一张新片的静态分镜样图。第一张是原片 ${frame.at} 秒的构图参考，保留原始比例、机位、主体位置、肢体姿态、视线、表情和光影。仅按方案修改指定部分。不画文字、拼贴或前后对照。后续 ${refs.length - (example ? 1 : 0)} 张是角色外观参考。${example ? (previous ? "最后一张是当前样图，以它为编辑底图，第一张只作原始构图与动作参考。本张修改优先于原方案和参考，只改指定细节，未提及的部分保留当前样图已有的调整。" : "最后一张是同一新片的造型参考，仅沿用脸、发型、服装和色调。构图和身体姿势严格以第一张原片为准，原片未入镜的部位不要补入。") : ""}\n制作方案：${direction?.plan ?? revision.text}\n画面：${frame.action}。${frame.lock}\n本张修改：${frame.note || "按方案执行"}`;
    const locked = model
      ? `制作唯一一张 ${ratio} 静态电影画面。图1为原片，精确复制相机、裁切、身体轮廓、遮挡、手臂顺序、视线和微表情。图2即下文第${anchor + 1}张定妆图，是同一个演员在相邻时刻的唯一真人定妆图，必须使用图2同一张脸及完全相同的服装、帽子、毛边、额饰，严格照搬五官比例与服装结构，只改变表演和机位至图1。绝不能复制图2的视线或取景。只画图1入镜部分，不增加物体。图2优先于文字对造型的概括。
定妆细节：${direction?.identity || "沿用图2可见造型"}。
本镜动作：${frame.action}。${frame.lock}
本镜修改：${frame.note || direction?.plan || revision.text}
输出单幅${ratio}，无文字，无拼贴。`
      : prompt;
    const r = await artwork(
      frame.provider || "nano",
      locked,
      dir,
      model
        ? [source, path.join(dir, model.file)]
        : [
            source,
            ...(direction && previous
              ? [refs.at(-1), ...refs.slice(0, -1)]
              : refs),
          ],
    );
    if (r.files) image = storeImages(r.files, dir, frame.note);
    else {
      const name = "art-" + token + ".png";
      fs.writeFileSync(dir + "/" + name, r.bytes);
      image = [
        {
          file: name,
          source: r.model,
          note: frame.note || "",
          time: Date.now(),
        },
      ];
    }
    for (const pic of image)
      if (anchor >= 0) pic.lookFile = model?.file ?? pic.file;
    if (direction && previous) {
      for (const pic of image) {
        pic.parentFile = previous.file;
        pic.direction = direction;
        pic.audit = await inspect(
          dir,
          source,
          path.join(dir, previous.file),
          path.join(dir, pic.file),
          direction,
          frame.note,
        ).catch(() => ({ pass: false, reason: "未能读取图像，请人工核对。" }));
      }
    }
  } catch (e) {
    error = e.message?.startsWith("Nano Banana")
      ? e.message
      : e.message?.startsWith("GPT")
        ? e.message
        : "无法生成样图，可重新生成或导入图片。";
  }
  const b = board(dir, null, null, n),
    f = b.frames[i];
  if (f.busy === token) {
    delete f.busy;
    if (image) {
      if (b.anchor === i) {
        b.looks ??= [];
        for (const pic of image)
          if (!b.looks.includes(pic.file)) b.looks.push(pic.file);
      }
      f.images.push(...image);
      f.selected = f.images.length - 1;
      f.approved = false;
    }
    f.error = error;
    write(dir, b);
  }
  active.delete(token);
  return Boolean(image?.length);
}
const selection = (b) => b.frames.map((f) => selectedImage(f)?.file);
async function finishSet(dir, n, token) {
  const start = board(dir, null, null, n);
  if (start.checking !== token) return;
  const files = selection(start);
  let result;
  if (files.every(Boolean) && !start.frames.some((f) => f.busy)) {
    result = await inspectSet(dir, files, start.anchor).catch(() => ({
      files,
      anchor: start.anchor,
      pass: false,
      reason: "整组检查未完成，请人工核对。",
    }));
  }
  const end = board(dir, null, null, n);
  if (end.checking === token) {
    delete end.checking;
    if (result && selection(end).every((x, i) => x === files[i]))
      (end.checks ??= []).push(result);
    write(dir, end);
  }
  active.delete(token);
}
export async function submitBoard(dir, data, base, ai) {
  if (data.op !== "feedback") return change(dir, data, base, ai);
  const b = board(dir, base, ai);
  if (!b.version || b.version !== data.version || b.seq !== data.seq)
    throw Error("样图已更新，请刷新后再试");
  if (
    b.confirmed ||
    b.checking ||
    b.frames.some((f) => f.busy || !f.images.length)
  )
    throw Error("请在全部样图齐全且可编辑时提交");
  const text = String(data.text || "").trim();
  if (!text || text.length > 1000) throw Error("请填写 1 到 1000 字的修改意见");
  await Promise.all(b.frames.map((f) => still(dir, Math.round(f.at * 1000))));
  const revision = current(dir).at(-1);
  const { notes, ...direction } = await distribute(
    dir,
    b.frames,
    text,
    { ...revision, text: b.direction?.plan || revision.text },
    b.feedback || [],
  );
  // Re-read and check the revision and sequence after model latency.
  return change(dir, { ...data, text, notes, direction }, base, ai);
}
export function change(dir, data, base, ai) {
  const revs = current(dir),
    n = revs.length,
    b = board(dir, base, ai, n);
  if (!n || data.version !== n || data.seq !== b.seq)
    throw Error("有新版本，请刷新页面后再试");
  const { op, index } = data,
    frame = b.frames[index];
  if (b.confirmed && op !== "reopen") throw Error("已确认，请先重新编辑");
  if (b.checking && op !== "approve")
    throw Error("正在统一造型并检查整组画面，请稍候");
  if (op === "checkSet") {
    if (
      !(b.anchor >= 0) ||
      !selection(b).every(Boolean) ||
      b.frames.some((f) => f.busy)
    )
      throw Error("请先选好全部样图");
    b.checking = randomUUID();
    active.add(b.checking);
    write(dir, b);
    void finishSet(dir, n, b.checking);
    return b;
  }
  if (op === "confirm") {
    if (b.frames.some((f) => !f.approved || f.busy || !f.images.length))
      throw Error("请逐张确认样图");
    b.confirmed = Date.now();
  } else if (op === "reopen") {
    if (!b.confirmed) throw Error("尚未确认");
    delete b.confirmed;
  } else if (op === "generate" || op === "feedback") {
    const ids =
      op === "feedback"
        ? b.frames.flatMap((_, i) => (data.notes[i] ? [i] : []))
        : index === -1
          ? b.frames
              .map((f, i) => (!f.images.length && !f.busy ? i : -1))
              .filter((i) => i >= 0)
          : [index];
    if (!ids.length || ids.some((i) => !b.frames[i] || b.frames[i].busy))
      throw Error("样图正在生成或已经齐全");
    if (op === "feedback") {
      b.direction = data.direction;
      b.anchor = data.direction.anchor;
      if (b.anchor >= 0 && !ids.includes(b.anchor)) {
        const file = selectedImage(b.frames[b.anchor]).file;
        b.looks ??= [];
        if (!b.looks.includes(file)) b.looks.push(file);
      }
      (b.feedback ??= []).push({
        direction: data.direction,
        time: Date.now(),
        text: data.text,
        notes: data.notes,
        from: b.frames.map((f) => selectedImage(f).file),
      });
    }
    if (
      !b.frames.some((f) => f.images.length) &&
      ids.length === b.frames.length
    )
      b.anchor = b.frames.length - 1;
    if (b.anchor >= 0) {
      b.checking = randomUUID();
      active.add(b.checking);
    }
    for (const i of ids) {
      const f = b.frames[i];
      f.note =
        op === "feedback"
          ? data.notes[i]
          : String(data.notes?.[i] ?? f.note ?? "").slice(0, 1000);
      if (op === "feedback") f.direction = data.direction;
      f.provider = data.provider === "codex" ? "codex" : "nano";
      f.busy = randomUUID();
      active.add(f.busy);
      delete f.error;
    }
    write(dir, b);
    const launch = (i, snapshot) =>
      make(dir, n, i, b.frames[i].busy, revs.at(-1), snapshot);
    void (async () => {
      if (ids.includes(b.anchor)) {
        ids.splice(ids.indexOf(b.anchor), 1);
        const made = await launch(b.anchor, b);
        if (!made) throw Error("定妆未完成");
      }
      const fresh = board(dir, base, ai, n);
      if (b.anchor >= 0 && !selectedImage(fresh.frames[b.anchor]))
        throw Error("缺少定妆图");
      for (let k = 0; k < ids.length; k += 2)
        await Promise.all(ids.slice(k, k + 2).map((i) => launch(i, fresh)));
    })()
      .catch(() => {
        const failed = board(dir, base, ai, n);
        for (const i of ids) {
          const f = failed.frames[i];
          if (f.busy && f.busy === b.frames[i].busy) {
            active.delete(f.busy);
            delete f.busy;
            f.error = "定妆未完成，请先重试定妆图";
          }
        }
        write(dir, failed);
      })
      .finally(() => b.checking && finishSet(dir, n, b.checking));
    return b;
  } else {
    if (!frame || frame.busy) throw Error("当前画面不可修改");
    if (op === "import") {
      if (
        !/^role-[a-f0-9-]+[.](jpg|webp|png)$/.test(data.ref) ||
        !fs.existsSync(dir + "/" + data.ref)
      )
        throw Error("图片不可用");
      frame.images.push({
        file: data.ref,
        source: "手动导入",
        time: Date.now(),
      });
      frame.selected = frame.images.length - 1;
      frame.approved = false;
      delete frame.error;
    } else if (
      op === "pick" &&
      Number.isInteger(data.pick) &&
      frame.images[data.pick]
    ) {
      if (frame.selected === data.pick) return b;
      frame.selected = data.pick;
      frame.note = selectedImage(frame).note || "";
      frame.direction = selectedImage(frame).direction;
      delete frame.error;
      frame.approved = false;
    } else if (
      op === "at" &&
      Number.isFinite(data.at) &&
      data.at >= 0 &&
      data.at < base.duration
    ) {
      frame.archive = [
        ...(frame.archive || []),
        {
          at: frame.at,
          images: frame.images,
          selected: frame.selected,
          legacyPicks: frame.legacyPicks,
        },
      ];
      Object.assign(frame, {
        at: data.at,
        action: "按选定时间的原片画面还原构图与表演",
        lock: "",
        images: [],
        selected: -1,
        legacyPicks: [],
        direction: undefined,
        approved: false,
        note: "",
        error: null,
      });
    } else if (op === "approve" && frame.images.length)
      frame.approved = !frame.approved;
    else throw Error("请先生成或导入样图");
  }
  write(dir, b);
  return b;
}
