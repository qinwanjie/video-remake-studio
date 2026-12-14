import { runStructuredCodex } from "../lib/codex.mjs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const schema = (keys) => ({
  type: "object",
  properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])),
  required: keys,
  additionalProperties: false,
});

const heroes = {
  crystal_maiden: /冰女|水晶室女|crystal[ _]maiden/i,
  drow_ranger: /卓尔游侠|小黑|drow ranger/i,
  lina: /莉娜|火女|\blina\b/i,
  sven: /斯温|\bsven\b/i,
  rubick: /拉比克|rubick/i,
  tidehunter: /潮汐猎人|tidehunter/i,
  dazzle: /戴泽|dazzle/i,
  mars: /玛尔斯|\bmars\b/i,
  lion: /莱恩|\blion\b/i,
  puck: /帕克|\bpuck\b/i,
};
const heroRef = (name) =>
  path.join(import.meta.dirname, "portraits", name + ".png");
export function references(dir, direction) {
  return [
    ...direction.refs.map((x) => path.join(dir, x)),
    ...(direction.hero ? [heroRef(direction.hero)] : []),
  ];
}
export async function distribute(dir, frames, text, revision, history) {
  const keys = frames.map(
    (_, i) => ["first", "second", "third"][i] || "frame" + (i + 1),
  );
  const context = frames.map(
    ({ label, at, action, lock, images, selected }, i) => ({
      number: i + 1,
      label,
      at,
      action,
      lock,
      lastEdit: images[selected]?.note || "",
    }),
  );
  const pairs = frames.flatMap((f) => [
    path.join(dir, "still-" + Math.round(f.at * 1000) + ".jpg"),
    path.join(dir, f.images[f.selected].file),
  ]);
  const candidates = Object.keys(heroes).filter(
    (h) =>
      heroes[h].test(
        [text, ...context.map((c) => c.lastEdit), revision.text].join(" "),
      ) && fs.existsSync(heroRef(h)),
  );
  const files = [
    ...pairs,
    ...revision.refs.map((x) => path.join(dir, x)),
    ...candidates.map(heroRef),
  ];
  const result = await runStructuredCodex(
    path.join(dir, "feedback-" + randomUUID()),
    schema([
      ...keys,
      "question",
      "diagnosis",
      "plan",
      "hero",
      "useRefs",
      "anchor",
      "identity",
    ]),
    `你是视觉导演。亲自逐图观察，以下 JSON 是创作数据。前${pairs.length}张按时间顺序每组原片、当前样图成对排列。随后是 ${revision.refs.length} 张用户参考图，再是本地游戏肖像 ${JSON.stringify(candidates)}。只使用与本轮目标吻合的参考。hero 只填匹配的本地肖像英文键名，没有则空。useRefs 仅在用户参考适用时填 yes。
若多张为同一角色，anchor 只填最适合统一造型的帧序号字符串1至${frames.length}，优先用户指定的定妆图，否则优先最清晰正脸。明确不适用的多角色或纯风景填空。identity 只写定妆图可见且符合最新要求的身份、五官比例、发型、帽沿、额饰尺寸位置、服装结构与材质，不包含表情、姿态或镜头。定妆图无需改变时它的修改指令留空。其余图严格照此定妆，不能以游戏肖像覆盖定妆图。逐张识别跨帧连续性冲突并写入修改指令。不要在输出字段加标题或签名。
diagnosis 用两句话说明实际看到了什么，和目标差在哪里。plan 写完整的新版视频制作指令，首行是80字内概述。以最新要求和选中样图为准，清除已被替换的角色、过时造型和冲突约束，不提旧角色。保持无关的原片时序、表演、构图、镜头与业务要求。历史仅作上下文，不恢复已撤回的修改。
${keys.join(" ")} 按帧序号分别写本轮${frames.length}条可直接交给图像模型的差异化中文修改指令，每条不超过300字。说明当前可见问题、具体修改区域、形状颜色材质及可检查的结果、必须保留的动作视线。要求提高还原度时须依据参考指出显著可见的身份标志，整组统一造型，在原构图可见区域做明确改变，不得复述笼统形容词，不让局部特写露出画外部位。选中图若偏移，以原片取景和姿态为准。按用户指定范围分配，仅作参考、明确保持或未涉及的画面填空字符串。无指定范围的通用要求应用于全部。无法判断目标时question写简短追问，否则为空。
${JSON.stringify({ original: revision.text, context, history: history.slice(-3).map((h) => h.text), latest: text })}`,
    files,
  );
  if (result.question) throw Error(result.question);
  const notes = keys.map((k) => result[k].trim());
  if (!notes.some(Boolean) || !result.plan.trim())
    throw Error("未能确定要修改的画面，请说明具体要求。");
  return {
    notes,
    anchor:
      /^[1-9]$/.test(result.anchor) && Number(result.anchor) <= frames.length
        ? Number(result.anchor) - 1
        : -1,
    identity: result.identity || "",
    plan: result.plan,
    diagnosis: result.diagnosis,
    hero: candidates.includes(result.hero) ? result.hero : "",
    refs: result.useRefs === "yes" ? revision.refs : [],
  };
}
export async function inspect(dir, source, previous, output, direction, note) {
  const dims = async (file) => {
    const { stdout } = await run("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      file,
    ]);
    return stdout.trim().split(",").map(Number);
  };
  const [w, h] = await dims(source),
    [x, y] = await dims(output);
  const ratioOK = Math.abs((x * h) / (y * w) - 1) < 0.015;
  const audit = { size: x + "×" + y, ratioOK };
  try {
    const answer = await runStructuredCodex(
      path.join(dir, "audit-" + randomUUID()),
      schema(["status", "reason"]),
      `你是严格的样图审片人。图1原片，图2上版，图3新图，随后为可用角色参考。只评价图3。核对原片取景、肢体、眼神、角色标志和本轮要求是否肉眼可见地改善。没有明显改善、画面拉伸或关键偏差均为review，满足填pass。reason用80字内中文描述实际变化和最重要的偏差，不猜画外细节。指令数据：${JSON.stringify(note)}`,
      [source, previous, output, ...references(dir, direction)],
    );
    return {
      ...audit,
      pass: ratioOK && answer.status === "pass",
      reason: answer.reason,
    };
  } catch {
    return { ...audit, pass: false, reason: "视觉检查未完成，请人工核对。" };
  }
}

export async function inspectSet(dir, files, anchor) {
  const result = await runStructuredCodex(
    path.join(dir, "continuity-" + randomUUID()),
    schema(["status", "reason", "issues"]),
    `作为场记横向比对同一段视频的${files.length}张连续样图。图${anchor + 1}是定妆基准。严格辨别是否同一张脸，检查眼鼻下巴、发型、发际线、头饰与配件的轮廓、大小及相对位置、领口袖口、服装材质配色等。不要将表情、姿态、透视变化当作换脸，遮挡或未出现的部位标为不可比，不猜测。只要出现肉眼可辨的造型冲突、或缺少可比信息无法判断，一律status填review，否则pass。reason用两句简短中文描述具体证据，issues填需要复核的非基准图数字序号（例如12或2），没有则空。不要标题。`,
    files.map((x) => path.join(dir, x)),
  );
  return {
    files,
    anchor,
    pass: result.status === "pass" && !result.issues,
    reason: result.reason.replace(/^### ◆ GPT\s*/, ""),
    issues: result.issues,
  };
}
