import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pipeline } from "node:stream/promises";

const run = promisify(execFile);
const source = path.join(import.meta.dirname, "heic.swift");
const binary = path.resolve(import.meta.dirname, "../.data/studio/heic");
let building;
async function converter() {
  if (
    fs.existsSync(binary) &&
    fs.statSync(binary).mtimeMs >= fs.statSync(source).mtimeMs
  )
    return;
  building ??= run("swiftc", [source, "-o", binary], {
    timeout: 60000,
  }).finally(() => {
    building = null;
  });
  await building.catch(() => {
    throw Error("HEIC 转换器不可用，请检查 Mac 的 Swift 命令行工具。");
  });
}
function detect(buf) {
  const str = buf.toString("latin1");
  if (str.startsWith("\xff\xd8\xff")) return "jpg";
  if (str.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (str.startsWith("RIFF") && str.slice(8, 12) === "WEBP") return "webp";
  if (
    str.slice(4, 8) === "ftyp" &&
    /^(heic|heix|hevc|hevx|mif1|msf1|heim|heis)$/.test(str.slice(8, 12))
  )
    return "heic";
  throw Error("无法识别图片，请选用 HEIC、HEIF、JPG、PNG 或 WebP。");
}
export async function saveReference(req, dir) {
  const size = Number(req.headers["content-length"]);
  if (!(size > 0 && size < 32000000)) throw Error("请选择小于 32 MB 的图片。");
  const name = "role-" + randomUUID(),
    tmp = path.join(dir, "." + name + ".upload"),
    jpg = tmp + ".jpg";
  try {
    await pipeline(
      req,
      fs.createWriteStream(tmp, { flags: "wx", mode: 0o600 }),
    );
    const header = Buffer.alloc(32);
    const fd = fs.openSync(tmp, "r");
    try {
      fs.readSync(fd, header);
    } finally {
      fs.closeSync(fd);
    }
    const ext = detect(header);
    const convert = ext === "heic";
    if (!convert && size >= 16000000)
      throw Error("JPG、PNG 或 WebP 请小于 16 MB。");
    if (convert) {
      await converter();
      await run(binary, [tmp, jpg], { timeout: 45000 }).catch(() => {
        throw Error("这张 HEIC / HEIF 无法解码，请检查照片是否完整。");
      });
    }
    const ref = name + "." + (convert ? "jpg" : ext);
    fs.renameSync(convert ? jpg : tmp, path.join(dir, ref));
    return { ref, converted: convert };
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(jpg, { force: true });
  }
}
