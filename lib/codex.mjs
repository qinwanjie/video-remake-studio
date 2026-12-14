import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const codexBinary = process.env.CODEX_BIN || "codex";

export async function runStructuredCodex(dir, schema, text, images = []) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const schemaFile = path.join(dir, "schema.json"),
    resultFile = path.join(dir, "result.json");
  await writeFile(schemaFile, JSON.stringify(schema));
  await writeFile(path.join(dir, "request.txt"), text);
  const args = [
    "exec",
    "--ignore-user-config",
    "--ephemeral",
    "--sandbox",
    "read-only",
    "--disable",
    "shell_tool",
    "-c",
    'web_search="disabled"',
    "--skip-git-repo-check",
    ...(process.env.CODEX_MODEL ? ["--model", process.env.CODEX_MODEL] : []),
    ...images.flatMap((file) => ["--image", file]),
    "--json",
    "--output-schema",
    schemaFile,
    "-o",
    resultFile,
    "-",
  ];
  const env = { ...process.env };
  delete env.TIKHUB_API_KEY;
  delete env.ARK_API_KEY;
  await new Promise((resolve, reject) => {
    const child = spawn(codexBinary, args, {
      cwd: dir,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let logs = "",
      settled = false;
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 3000).unref();
      finish(new Error("AI 超时，请稍后重试。"));
    }, 240000);
    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      writeFile(path.join(dir, "events.log"), logs).catch(() => {});
      error ? reject(error) : resolve();
    }
    const log = (chunk) => {
      if (logs.length < 500000) logs += chunk;
    };
    child.stdout.on("data", log);
    child.stderr.on("data", log);
    child.on("error", () =>
      finish(new Error("无法启动 Codex，请检查 CLI 安装与登录。")),
    );
    child.stdin.on("error", () => {});
    child.on("close", (code) =>
      finish(
        code === 0
          ? null
          : new Error("AI 调用失败，请检查 Codex 登录或稍后重试。"),
      ),
    );
    child.stdin.end(text);
  });
  return JSON.parse(await readFile(resultFile, "utf8"));
}
