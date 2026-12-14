import path from "node:path";
export const countInputs = (rows) =>
  rows.filter((x) => x.role === "button" && x.text === "素材").length;
export function named(rows, file, role) {
  const name = path.basename(file),
    stem = path.parse(name).name;
  return rows.some((x) => x.role === role && [name, stem].includes(x.text));
}
export function busyUpload(rows) {
  return rows.some((x) => /^(上傳中|處理中|上传中|处理中)/.test(x.text));
}
export function promptBlock(rows) {
  if (rows.some((x) => /上傳失敗|上传失败/.test(x.text)))
    throw Error("素材上传失败，请关闭失败提示，再重试当前步骤。");
  if (
    rows.some(
      (x) =>
        /使用權|使用权|同意條款|同意条款/.test(x.text) ||
        (x.role === "button" && /^(同意|接受|登入|登录|我同意)$/.test(x.text)),
    )
  )
    throw Error("请在原 Flow 窗口核对授权或登录提示，处理后回到这里继续。");
}
export async function restoreInputs(a, files, completed, retry) {
  await a.guard();
  const rows = await a.snap();
  if (
    rows.some((x) => /^\d+%$|生成中|正在生成/.test(x.text)) &&
    !busyUpload(rows)
  )
    throw Error("检测到进行中的任务。若已手动开始生成，请选择「仅取回成片」。");
  promptBlock(rows);
  const count = countInputs(rows);
  if (count < completed || count > files.length || count > completed + 1)
    throw Error(
      "提示词中的素材数量和上次进度不符，请核对原窗口。如已开始生成，请仅取回成片。",
    );
  if (
    count > completed &&
    !named(rows, files[completed], "group") &&
    !named(rows, files[completed], "statictext")
  )
    throw Error("无法核对手动添加的素材，请检查当前素材后再继续。");
  const file = files[count];
  if (!file || count > completed) return { count, skip: false };
  if (
    busyUpload(rows) ||
    (named(rows, file, "statictext") && a.find(rows, "新增至提示詞", "button"))
  )
    return { count, skip: true };
  if (named(rows, file, "group"))
    throw Error(
      "素材已在项目内，请选中 " +
        path.basename(file) +
        " 或将其加入提示词，再继续。",
    );
  if (!retry)
    throw Error("尚未识别到当前素材。若上传失败，请点「重试当前步骤」。");
  return { count, skip: false };
}
