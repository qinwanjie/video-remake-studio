import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const cli =
  process.env.OMNIGET_BIN ||
  path.resolve(import.meta.dirname, "../.data/studio/omni/omniget-cli");

export async function download(url, dir) {
  if (!fs.existsSync(cli)) throw Error("本地 OmniGet CLI 不可用，请检查安装。");
  const dest = fs.mkdtempSync(path.join(dir, "omniget-"));
  let result;
  try {
    const { stdout } = await exec(
      cli,
      ["--json", "download", "-o", dest, url.href],
      {
        cwd: dest,
        timeout: 150000,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    for (const line of stdout.split("\n")) {
      if (!line.startsWith("{")) continue;
      const event = JSON.parse(line);
      if (event.type === "complete" && event.success) result = event;
    }
  } catch (e) {
    throw Error(
      e.killed
        ? "OmniGet 下载超时，请重试或导入本地文件。"
        : "OmniGet 未能下载该视频。请检查分享链接是否可公开播放，或直接导入视频。",
    );
  }
  const file = path.resolve(dest, result?.file_path || ".");
  if (
    path.dirname(file) !== dest ||
    !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()
  )
    throw Error("OmniGet 未返回有效的视频文件。");
  if (fs.statSync(file).size > 400 * 1024 * 1024)
    throw Error("视频超过 400 MB，请先截取片段。");
  try {
    const { stdout } = await exec(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height:format=duration",
        "-of",
        "json",
        file,
      ],
      { timeout: 15000 },
    );
    const { streams, format } = JSON.parse(stdout);
    if (!streams?.[0]?.width || !(+format.duration > 0)) throw Error();
    if (+format.duration > 180) throw new RangeError();
  } catch (e) {
    throw Error(
      e instanceof RangeError
        ? "请使用 3 分钟内的片段。"
        : "OmniGet 返回的文件无法解码，请重试或导入本地视频。",
    );
  }
  fs.renameSync(file, path.join(dir, "original"));
  const sourceTitle = path.parse(file).name.slice(0, 150);
  return {
    title: sourceTitle,
    sourceTitle,
    via: "OmniGet",
    platform: result.platform,
  };
}
