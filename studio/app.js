const $ = (id) => document.getElementById(id),
  all = (s) => [...document.querySelectorAll(s)];
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const fmt = (t) =>
  String(Math.floor(t / 60)).padStart(2, "0") +
  ":" +
  (t % 60).toFixed(2).padStart(5, "0");
const pct = (n) => Math.round(n * 100) + "%";
let job,
  base,
  ai,
  child,
  v,
  r,
  mode,
  tab,
  motion,
  other,
  timer,
  raf,
  seq = 0,
  masking = false,
  toastTimer,
  selectedFace = 0;
const media = (id, n) => "/media/" + id + "/" + n;
const title = (j) => (j.sample ? j.title : j.aiResult?.title || j.title);
function toast(s) {
  $("toast").textContent = s;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3800);
}
async function api(url, body) {
  const res = await fetch(
    url,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "X-Studio": "1" },
          body: body instanceof File ? body : JSON.stringify(body),
        },
  );
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "请求失败");
  return data;
}
function modal(t, html) {
  $("dt").textContent = t;
  $("content").innerHTML = html;
  $("dialog").showModal();
}
$("close").onclick = () => $("dialog").close();
$("help").onclick = () =>
  modal(
    "导入与数据使用",
    "<p>支持抖音、B 站、小红书、YouTube、TikTok 和 Instagram 公开链接。由本机 OmniGet 解析并下载。平台限制时可直接导入本地文件。</p><p>视频最长 3 分钟，文件小于 400 MB。默认高精度模式每秒最多检测 60 次，关闭后每秒最多检测 4–8 次。</p><p>启用 Codex 编导会提交抽帧、识别文字、转写及改编想法。关闭后仅做本地媒体分析。确认方案不会自动调用 Flow 或扣除生成积分。</p>",
  );
$("history").onclick = async () => {
  const jobs = await api("/jobs");
  modal(
    "项目记录",
    jobs
      .map(
        (j) =>
          '<button class="beat history" data-id="' +
          j.id +
          '">' +
          (j.status === "ready"
            ? '<img src="' + media(j.id, "shot0.jpg") + '">'
            : "") +
          "<span>" +
          esc(j.title) +
          "<small>" +
          (j.sample ? "历史样片" : new Date(j.created).toLocaleString()) +
          " · " +
          { ready: "已拆解", error: "未完成", queue: "等待中", busy: "处理中" }[
            j.status
          ] +
          "</small></span></button>",
      )
      .join("") || "暂无记录",
  );
  all("[data-id]").forEach(
    (b) =>
      (b.onclick = () => {
        $("dialog").close();
        load(b.dataset.id);
      }),
  );
};
$("import").onclick = () => $("local").click();
async function start(f, out = false) {
  const flags = {
    idea: $("idea").value,
    ai: $("ai").checked,
    full: $("full").checked,
  };
  if (!f && !$("url").value.trim()) {
    $("url").focus();
    return toast("请粘贴视频链接或导入本地文件");
  }
  const params = new URLSearchParams({
    name: f?.name || "",
    idea: flags.idea,
    full: out || flags.full ? 1 : 0,
    ...(flags.ai ? { ai: 1 } : {}),
  });
  $("start").disabled = true;
  $("start").textContent = f ? "导入中…" : "正在提交…";
  try {
    const data = f
      ? await api("/upload" + (out ? "/" + job.id : "") + "?" + params, f)
      : await api("/create", { ...flags, url: $("url").value });
    if (!out) {
      $("url").value = "";
      $("idea").value = "";
    }
    load(data.id, out ? 4 : 0);
  } catch (e) {
    toast(e.message);
  } finally {
    $("start").disabled = false;
    $("start").textContent = "开始拆解";
  }
}
$("create").onsubmit = (e) => {
  e.preventDefault();
  start();
};
for (const id of ["local", "output"])
  $(id).onchange = (e) => {
    const f = e.target.files[0];
    if (f) start(f, id === "output");
    e.target.value = "";
  };
document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f?.type.startsWith("video/")) start(f, stage === 2 || stage === 3);
};
const ready = (j) => j?.status === "ready";
async function load(id, next = 0, version) {
  const token = ++seq;
  clearTimeout(timer);
  clearTimeout(boardTimer);
  cancelAnimationFrame(raf);
  v?.pause();
  if (!id) id = (await api("/jobs"))[0]?.id;
  if (!id) {
    entry(true);
    $("work").innerHTML =
      '<section class="loading">粘贴链接或导入第一条视频</section>';
    return;
  }
  const j = await api("/jobs/" + id);
  if (token !== seq) return;
  if (!j?.id) {
    history.replaceState(null, "", "/");
    return load();
  }
  history.replaceState(null, "", "#" + id);
  job = j;
  entry(false);
  base = j.base;
  ai = j.aiResult;
  tab = next;
  masking = false;
  selectedFace = 0;
  child = j.children.find((c) => c.id === version) || j.children.at(-1);
  if (!ready(j)) {
    entry(true);
    $("work").innerHTML =
      '<section class="loading"><h2>' +
      esc(j.title) +
      "</h2><p>" +
      esc(
        j.error ||
          (j.status === "queue" ? "排队中" : j.progress?.title || "读取视频"),
      ) +
      "</p>" +
      (j.error
        ? '<button id="retry">重新处理</button>'
        : '<progress max="100" value="' +
          (j.progress?.percent || 1) +
          '"></progress><small>可以切换项目，后台会继续处理</small>') +
      "</section>";
    if (j.error)
      $("retry").onclick = async () => {
        await api("/retry/" + id, {});
        load(id);
      };
    else timer = setTimeout(() => load(id, next), 1500);
    return;
  }
  const [m, o] = await Promise.all(
    [j, child].map((k) =>
      ready(k) ? api(media(k.id, "motion.json")).catch(() => null) : null,
    ),
  );
  if (token !== seq) return;
  motion = m;
  other = o;
  mode = next === 4 && ready(child) ? 1 : 0;
  render();
  stepTo(
    next === 4
      ? 3
      : j.board.confirmed
        ? child
          ? 3
          : 2
        : j.board.version
          ? 1
          : 0,
    false,
  );
  if (child && !ready(child) && !child.error) {
    const poll = async () => {
      const c = (await api("/jobs/" + id)).children.at(-1);
      if (token !== seq) return;
      if (ready(c) || c.error) return load(id, 4);
      child = c;
      if (tab === 4) panel();
      timer = setTimeout(poll, 1800);
    };
    timer = setTimeout(poll, 1800);
  }
}
const keys = ["编导方案", "镜头拆解", "表演数据", "声音文字", "成片验收"];
function render() {
  const d = base.duration;
  const screen = (id, k, label) =>
    '<div class="screen"><video id="' +
    k +
    '" playsinline preload="auto" ' +
    (k === "r" ? "muted" : "") +
    ' src="' +
    media(id, "preview.mp4") +
    '"></video><canvas id="c' +
    k +
    '"></canvas><b>' +
    label +
    "</b></div>";
  $("work").innerHTML =
    `<div class="line title"><h1>${esc(title(job))}</h1><span class="tag">${job.sample ? "历史样片" : "✓ 拆解完成"}</span><div class="fill"></div><span class="muted">${base.width} × ${base.height}　 ${base.fps} fps　 ${fmt(d)}　 ·　 ${base.shots.length} 个镜头</span></div><nav id="steps" aria-label="制作步骤"></nav><div class="line" id="guide"></div><div id="board"></div>
 <div class="grid" id="videoGrid"><section><div class="line tools"><div class="seg" id="switch"><button>原片</button><button>同步对照</button><button>成片</button></div><span class="fill"></span><label><input type="checkbox" id="skeleton"> 骨骼</label><label><input type="checkbox" id="face"> 面部</label><button class="small" id="mask">选区分割</button></div>
 <div id="screens" class="screens ${base.height > base.width ? "tall" : ""}">${screen(job.id, "v", "原片")}${ready(child) ? screen(child.id, "r", "成片") : ""}</div>
 <div class="line control"><button id="play" class="play" aria-label="播放">▶</button><button id="prev" title="上一帧">｜‹</button><button id="next" title="下一帧">›｜</button><span class="time" id="clock"></span><span class="fill"></span><select aria-label="倍速" id="speed"><option>0.25×</option><option>0.5×</option><option selected>1×</option><option>1.5×</option></select><button id="mute">静音</button><button id="expand">全屏</button></div>
 <div id="track" class="track" role="slider" tabindex="0" aria-label="定位时间" aria-valuemin="0" aria-valuemax="${d}"><canvas id="wave" width="1460" height="100"></canvas><div id="needle"></div></div><div class="line ticks" id="ticks"></div>
 <div class="line"><h3>分镜时间轴</h3><span class="fill"></span><small>点击画面定位原片</small></div><div class="rail">${base.shots.map((s, i) => '<button data-shot="' + i + '"><img src="' + media(job.id, "shot" + i + ".jpg") + '">' + String(i + 1).padStart(2, "0") + "　" + fmt(s.start) + "</button>").join("")}</div>
 <div class="line foot"><a href="${media(job.id, "original")}" download="原片-${job.id}.mp4">下载原片</a><a href="${media(job.id, "base.json")}" download>原片档案</a><a href="${media(job.id, "landmarks.ndjson")}" download>逐点数据</a>${ready(child) ? '<a href="' + media(child.id, "original") + '" download="成片-' + child.id + '.mp4">下载成片</a>' : ""}</div></section>
 <section><div class="tabs">${keys.map((k) => "<button>" + k + "</button>").join("")}</div><div class="pane" id="pane"></div></section></div>`;
  v = $("v");
  r = $("r");
  v.onloadedmetadata = () => {
    if (!v.currentTime && mode === 0)
      seek(
        job.board.frames[1].at,
      );
  };

  all("#switch button").forEach((b, i) => (b.onclick = () => switchMode(i)));
  all(".tabs button").forEach(
    (b, i) =>
      (b.onclick = () => {
        tab = i;
        panel();
        if (i === 4 && r) stepTo(3, false);
        else if (i !== 4 && stage === 3) {
          stepTo(0, false);
          tab = i;
          panel();
        }
      }),
  );
  all("[data-shot]").forEach(
    (b, i) =>
      (b.onclick = () => {
        if (mode === 2) switchMode(0);
        seek(base.shots[i].start);
      }),
  );
  $("skeleton").onchange = $("face").onchange = () => paint();
  $("play").onclick = toggle;
  $("prev").onclick = () => step(-1);
  $("next").onclick = () => step(1);
  $("speed").onchange = () => {
    for (const x of [v, r])
      if (x) x.playbackRate = parseFloat($("speed").value);
  };
  $("expand").onclick = () => $("screens").requestFullscreen();
  $("mute").onclick = () => {
    master().muted = !master().muted;
    $("mute").textContent = master().muted ? "开声" : "静音";
  };
  $("track").onpointerdown = (e) => {
    $("track").setPointerCapture(e.pointerId);
    scrub(e);
  };
  $("track").onpointermove = (e) => {
    if ($("track").hasPointerCapture(e.pointerId)) scrub(e);
  };
  $("mask").onclick = () => {
    if (mode === 2) switchMode(0);
    pause();
    masking = !masking;
    v.style.cursor = masking ? "crosshair" : "";
    $("mask").textContent = masking ? "点选原片人物" : "选区分割";
  };
  v.onclick = (e) => (masking ? segment(e) : toggle());
  if (r) r.onclick = toggle;
  for (const x of [v, r])
    if (x) {
      x.onseeked = paint;
      x.onended = () => {
        if (x === master()) pause();
      };
    }
  switchMode(mode);
  panel();
}
function master() {
  return mode === 2 ? r : v;
}
function pause() {
  v.pause();
  r?.pause();
  $("play").textContent = "▶";
  cancelAnimationFrame(raf);
}
function toggle() {
  const x = master();
  if (!x.paused) return pause();
  if (x.ended) seek(0);
  x.play().catch(() => toast("预览加载中，请稍后重试"));
  if (mode === 1 && r.currentTime < child.base.duration)
    r.play().catch(() => {});
  $("play").textContent = "Ⅱ";
  const loop = () => {
    if (mode === 1 && v.currentTime < child.base.duration) {
      if (Math.abs(r.currentTime - v.currentTime) > 0.1)
        r.currentTime = v.currentTime;
      if (r.paused && !v.paused) r.play().catch(() => {});
    }
    paint();
    if (!master().paused) raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}
function switchMode(i) {
  if (i && !r) {
    toast("导入成片后可对照");
    return $("output").click();
  }
  pause();
  let t = master().currentTime;
  mode = i;
  v.parentNode.style.display = i === 2 ? "none" : "grid";
  if (r) {
    r.parentNode.style.display = i ? "grid" : "none";
    r.muted = i !== 2;
  }
  $("screens").classList.toggle("duo", i === 1);
  all("#switch button").forEach((b, n) => b.classList.toggle("on", n === i));
  $("mute").textContent = master().muted ? "开声" : "静音";
  const a = i === 2 ? child.base : base,
    c = $("wave").getContext("2d");
  c.clearRect(0, 0, 1460, 100);
  c.fillStyle = "#79b5f1";
  a.wave.forEach((w, n) =>
    c.fillRect((n * 1460) / 240, 49 - w * 44, 4, 2 + w * 88),
  );
  c.fillStyle = "#2172cd";
  a.shots.forEach((s) => c.fillRect((1460 * s.start) / a.duration, 0, 2, 100));
  $("ticks").innerHTML = Array.from(
    { length: 5 },
    (_, n) => "<span>" + fmt((a.duration * n) / 4) + "</span>",
  ).join("");
  $("track").setAttribute("aria-valuemax", a.duration);
  seek(t);
}
function duration() {
  return (mode === 2 ? child.base : base).duration;
}
function seek(t) {
  master().currentTime = Math.max(0, Math.min(t, duration()));
  if (mode === 1) r.currentTime = master().currentTime;
  paint();
}
function step(n) {
  pause();
  seek(master().currentTime + n / (mode === 2 ? child.base : base).fps);
}
function scrub(e) {
  const a = $("track").getBoundingClientRect();
  seek(((e.clientX - a.x) / a.width) * duration());
}
document.onkeydown = (e) => {
  if (
    $("videoGrid")?.hidden ||
    !v?.isConnected ||
    $("dialog").open ||
    e.target.closest("input,button,textarea,select")
  )
    return;
  if (["ArrowLeft", "ArrowRight", " "].includes(e.key)) {
    e.preventDefault();
    e.key === " " ? toggle() : step(e.key === "ArrowLeft" ? -1 : 1);
  }
};
function fit(x) {
  const s = Math.min(
    x.clientWidth / x.videoWidth,
    x.clientHeight / x.videoHeight,
  );
  return [
    (x.clientWidth - x.videoWidth * s) / 2,
    (x.clientHeight - x.videoHeight * s) / 2,
    x.videoWidth * s,
    x.videoHeight * s,
  ];
}
async function segment(e) {
  const [dx, dy, w, h] = fit(v),
    x = (e.offsetX - dx) / w,
    y = (e.offsetY - dy) / h;
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
  $("mask").click();
  $("mask").disabled = true;
  $("mask").textContent = "分割中…";
  try {
    const a = await api("/mask/" + job.id, { x, y, t: v.currentTime });
    modal(
      "SAM 2 · 当前帧选区",
      '<img class="full" src="' +
        a.path +
        '"><p>单帧分割预览，可核对选区边缘与遮挡。</p><a download href="' +
        a.path +
        '">下载预览</a>',
    );
  } catch (e) {
    toast(e.message);
  } finally {
    $("mask").disabled = false;
    $("mask").textContent = "选区分割";
  }
}
function row(m, t) {
  const r = m?.rows;
  if (!r?.length) return;
  let lo = 0,
    hi = r.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (r[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo && t - r[lo - 1].t < r[lo].t - t ? r[lo - 1] : r[lo];
}
function draw(x, m) {
  const c = $("c" + x.id),
    ctx = c.getContext("2d");
  if (c.width !== x.clientWidth || c.height !== x.clientHeight) {
    c.width = x.clientWidth;
    c.height = x.clientHeight;
  }
  ctx.clearRect(0, 0, c.width, c.height);
  const a = row(m, x.currentTime);
  if (!a || !x.videoWidth) return;
  const [dx, dy, w, h] = fit(x);
  ctx.save();
  ctx.translate(dx, dy);
  function lines(k, links, color) {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const [i, j] of links)
      if (k[i][2] > 0.34 && k[j][2] > 0.34) {
        ctx.moveTo(k[i][0] * w, k[i][1] * h);
        ctx.lineTo(k[j][0] * w, k[j][1] * h);
      }
    ctx.stroke();
    for (const p of k)
      if (p[2] > 0.34) ctx.fillRect(p[0] * w - 2, p[1] * h - 2, 4, 4);
  }
  if ($("skeleton").checked) {
    for (const { id, k } of a.p)
      lines(
        k,
        [
          [5, 6],
          [5, 7],
          [7, 9],
          [6, 8],
          [8, 10],
          [5, 11],
          [6, 12],
          [11, 12],
          [11, 13],
          [13, 15],
          [12, 14],
          [14, 16],
        ],
        ["#47f7dc", "#ffcb50", "#c1a4ff", "#66dfff"][id % 4],
      );
    for (const k of a.h)
      lines(
        k,
        Array.from({ length: 20 }, (_, i) => [i % 4 === 0 ? 0 : i, i + 1]),
        "#ff9faa",
      );
  }
  if ($("face").checked)
    a.f.forEach((f, i) => {
      ctx.strokeStyle = "#72e5ff";
      ctx.beginPath();
      ctx.arc(f.x * w, f.y * h, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "white";
      ctx.fillText(i + 1, f.x * w + 16, f.y * h);
    });
  ctx.restore();
}
function paint() {
  if (!v?.isConnected) return;
  const t = master().currentTime;
  $("clock").textContent = fmt(t) + " / " + fmt(duration());
  $("needle").style.left = (100 * t) / duration() + "%";
  $("track").setAttribute("aria-valuenow", t);
  if (mode !== 2) draw(v, motion);
  if (mode) draw(r, other);
  all("[data-shot]").forEach((b, i) =>
    b.classList.toggle(
      "on",
      mode !== 2 && t >= base.shots[i].start && t < base.shots[i].end,
    ),
  );
  if ($("live")) live();
  if ($("diff")) diff();
}
window.onresize = () => paint();
const note = (s) => '<div class="note">' + s + "</div>",
  warn = (s) => '<div class="warn">' + esc(s) + "</div>",
  block = (t, s) =>
    '<div class="block"><h3>' + t + "</h3><p>" + esc(s) + "</p></div>";
const beat = (t, s, l = "") =>
  '<button class="beat" data-time="' +
  Number(t) +
  '"><span class="num">' +
  fmt(t) +
  "</span><span>" +
  esc(s) +
  "<small>" +
  esc(l) +
  "</small></span></button>";
function samplingPanel(s) {
  if (!s) return "";
  return (
    '<div class="block"><h3>高精度 · 自适应抽帧</h3><p class="muted">动作检测 ' +
    s.tracked +
    " 帧 · 编导选帧 " +
    s.times.length +
    " 张</p><details><summary>变化较大的时刻 · 点击回看</summary>" +
    (s.peaks.map((e) => beat(e.at, e.label, "自动检测，需对照原片")).join("") ||
      "未检测到明显变化") +
    "</details></div>"
  );
}
function panel() {
  all(".tabs button").forEach((b, i) => b.classList.toggle("on", tab === i));
  const a = ai || {},
    revs = job.revisions,
    draft =
      revs.at(-1)?.text ||
      [
        a.plan || job.idea || "仅换指定角色，完整保留原片的镜头、动作和表情。",
        a.flow,
      ]
        .filter(Boolean)
        .join("\n\n");
  let html = "";
  if (tab === 0) {
    html = note(
      "<h3>建议方案</h3>" +
        esc(draft.split("\n")[0]) +
        (revs.length ? "<br>✓ 已校对 · v" + revs.length : ""),
    );
    if (!ai)
      html +=
        warn(job.aiError || "已完成本地分析，未启用 AI 编导") +
        '<button id="direct">提交抽帧和转写给 Codex 分析</button>';
    html +=
      '<button class="full" id="edit">' +
      (revs.length ? "修改方案与角色参考" : "编辑方案与角色参考") +
      "</button>";
    if (ai)
      html +=
        block("原片讲了什么", a.summary) +
        block("可能吸引观众的地方", a.appeal) +
        block("不足与待核对项", a.weakness);
    if (job.idea) html += block("你的改编想法", job.idea);
    if (job.via) html += block("原片来源 · " + esc(job.via), job.sourceTitle);
    if (job.url)
      html +=
        '<a target="_blank" rel="noreferrer" href="' +
        esc(job.url) +
        '">查看来源 ↗</a>';
  } else if (tab === 1) {
    html =
      '<h3>关键表演与镜头语言</h3><p class="muted">基于抽帧的编导判断，点击时间回看原片。</p>' +
      samplingPanel(job.adaptive) +
      (a.beats || []).map((b) => beat(b.at, b.action, b.lock)).join("") +
      '<div class="block"><h3>切点检测 · ' +
      base.shots.length +
      " 镜</h3>" +
      base.shots
        .map((s, i) =>
          beat(
            s.start,
            "镜头 " + (i + 1) + "　" + (s.end - s.start).toFixed(2) + " 秒",
            "结束于 " + fmt(s.end),
          ),
        )
        .join("") +
      "</div>";
  } else if (tab === 2) {
    html = motion
      ? '<h3>当前帧附近的检测结果</h3><p class="muted">每秒约 ' +
        motion.rate +
        " 次采样 · " +
        motion.rows.length +
        " 个采样点</p>" +
        samplingPanel(job.adaptive) +
        '<div id="live"></div><div class="line"><button id="less">上一张脸</button><button id="more">下一张脸</button></div>' +
        warn(
          "检测框编号只对应当前帧。遮挡、口罩、背景人物和非人形角色可能导致漏检或误检。表情系数不代表真实情绪。",
        )
      : "暂未取得动作数据";
  } else if (tab === 3) {
    html =
      base.warnings.map(warn).join("") +
      '<h3>Whisper 转写</h3><p class="muted">歌词、方言与混响可能影响识别结果。</p>' +
      (base.speech
        .map((s) => beat(s.at, s.text, "至 " + fmt(s.end)))
        .join("") || "<p>未识别到可靠对白</p>") +
      '<h3 class="block">画面文字 · OCR</h3>' +
      (base.ocr.map((s) => beat(s.at, s.text)).join("") || "未识别到画面文字");
  } else {
    html =
      '<div class="line wrap"><select id="version">' +
      job.children
        .map(
          (k, i) =>
            '<option value="' +
            k.id +
            '" ' +
            (k === child ? "selected" : "") +
            ">版本 " +
            (i + 1) +
            " · " +
            esc(k.title.slice(0, 20)) +
            "</option>",
        )
        .join("") +
      '</select><button id="again">导入成片</button></div>';
    if (ready(child)) {
      const c = child.base;
      html +=
        stat(
          "原片 / 成片时长",
          base.duration.toFixed(2) + " / " + c.duration.toFixed(2) + " s",
        ) +
        stat("原片 / 成片镜头数", base.shots.length + " / " + c.shots.length);
      if (mismatch())
        html += warn(
          "时长或切点数量不同，按相同秒数播放可能对应不同情节。已停用自动手势对照，请逐镜核对。",
        );
      else html += '<div id="diff"></div>' + flags();
      html +=
        '<h3 class="block">成片时间轴</h3>' +
        c.shots
          .map((s, i) =>
            beat(
              s.start,
              "成片镜头 " +
                (i + 1) +
                " · " +
                (s.end - s.start).toFixed(2) +
                " 秒",
            ),
          )
          .join("")
          .replaceAll("data-time", "data-result");
    } else if (child)
      html += child.error
        ? warn(child.error) + '<button id="retryChild">重试</button>'
        : "<p>" +
          esc(child.progress?.title || "成片排队中") +
          '</p><progress max="100" value="' +
          (child.progress?.percent || 1) +
          '"></progress>';
    else
      html +=
        "<p>先校对方案，在 Google Flow 制作，再导入生成视频进行同步对照。</p>";
  }
  $("pane").innerHTML = html;
  $("pane").scrollTop = 0;
  all("[data-time]").forEach(
    (b) =>
      (b.onclick = () => {
        if (mode === 2) switchMode(0);
        pause();
        seek(+b.dataset.time);
      }),
  );
  all("[data-result]").forEach(
    (b) =>
      (b.onclick = () => {
        switchMode(2);
        seek(+b.dataset.result);
      }),
  );
  if ($("edit")) $("edit").onclick = () => edit(draft);
  if ($("direct"))
    $("direct").onclick = async () => {
      await api("/retry/" + job.id, { ai: true });
      load(job.id);
    };
  if ($("more"))
    for (const [b, i] of [
      ["more", 1],
      ["less", -1],
    ])
      $(b).onclick = () => {
        selectedFace += i;
        $("face").checked = true;
        paint();
      };
  if ($("again")) {
    $("again").onclick = () => $("output").click();
    $("version").onchange = (e) => load(job.id, 4, e.target.value);
  }
  if ($("retryChild"))
    $("retryChild").onclick = async () => {
      await api("/retry/" + child.id, {});
      load(job.id, 4);
    };
  paint();
}
const imageFormats =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
const providerOptions =
  '<option value="nano">Nano Banana · Antigravity</option><option value="codex">GPT Image · Codex</option>';
function edit(txt) {
  const list = job.revisions;
  let refs = list.at(-1)?.refs || [];
  modal(
    "校对改编方案",
    '<p>指定要换的人物和对应参考图，写明要保留的镜头与表情。</p><textarea id="draft" rows="11">' +
      esc(txt) +
      '</textarea><p><label>角色参考图（可选，最多三张）<input id="refs" type="file" multiple accept="' +
      imageFormats +
      '"></label><small>支持 iPhone HEIC / HEIF，自动在本机转为 JPG。</small></p><div id="photos" class="line"></div><p><label>出图方式　<select id="provider">' +
      providerOptions +
      '<option value="manual">仅选帧，手动导入</option></select></label></p><div class="line wrap"><button class="primary full" id="save">确认方案并自动出图 →</button></div><p id="msg" class="muted">默认用 Nano Banana。生成时会将原帧、造型参考和方案交给所选工具并使用其额度。</p>' +
      list
        .map(
          (v, i) =>
            '<p><button class="rev" data-i="' +
            i +
            '">恢复 v' +
            (i + 1) +
            " 到草稿</button> " +
            new Date(v.time).toLocaleString() +
            "</p>",
        )
        .join(""),
  );
  $("provider").value = list.at(-1)?.provider || "manual";
  $("provider").onchange = () => {
    const manual = $("provider").value === "manual";
    $("save").textContent = manual
      ? "确认方案，手动导入 →"
      : "确认方案并自动出图 →";
    $("msg").textContent = manual
      ? "只提取原片画面，不调用出图模型。"
      : `新方案预计 ${job.suggestedFrames} 张。每 5 秒一张或每个有效镜头一张，取较大值，最少 3 张、最多 9 张。生成会使用所选工具额度，同版已有样图保留。`;
  };
  $("provider").onchange();
  const photos = () => {
    $("photos").innerHTML =
      refs
        .map((x) => '<img width="70" src="' + media(job.id, x) + '">')
        .join("") +
      (refs.length ? '<button id="clearRefs">清空参考图</button>' : "");
    if ($("clearRefs"))
      $("clearRefs").onclick = () => {
        refs = [];
        $("refs").value = "";
        photos();
      };
  };
  photos();
  $("refs").onchange = async () => {
    const files = [...$("refs").files];
    if (files.length > 3) {
      $("refs").value = "";
      $("msg").textContent = "最多三张参考图";
      return;
    }
    if (!files.length) return;
    const input = $("refs"),
      save = $("save"),
      msg = $("msg"),
      id = job.id;
    input.disabled = save.disabled = true;
    msg.textContent = "正在读取并处理参考图…";
    try {
      const result = await Promise.all(files.map((f) => api("/ref/" + id, f)));
      if (!input.isConnected || job.id !== id) return;
      refs = result.map((x) => x.ref);
      photos();
      $("provider").onchange();
      if (result.some((x) => x.converted))
        msg.textContent = "HEIC / HEIF 已在本机转为 JPG。" + msg.textContent;
    } catch (e) {
      input.value = "";
      msg.textContent = e.message;
    } finally {
      input.disabled = save.disabled = false;
    }
  };
  all(".rev").forEach(
    (b) =>
      (b.onclick = () => {
        $("draft").value = list[b.dataset.i].text;
        refs = list[b.dataset.i].refs || [];
        photos();
      }),
  );
  $("save").onclick = async () => {
    try {
      const text = $("draft").value.trim(),
        provider = $("provider").value;
      $("save").disabled = true;
      if (
        !list.length ||
        text !== list.at(-1).text.trim() ||
        JSON.stringify(refs) !== JSON.stringify(list.at(-1).refs || [])
      )
        job = await api("/approve/" + job.id, {
          text,
          version: list.length,
          refs,
          provider,
        });
      else if (
        provider !== "manual" &&
        !job.board.confirmed &&
        job.board.frames.some((f) => !f.images.length && !f.busy)
      ) {
        job.board = await api("/board/" + job.id, {
          op: "generate",
          index: -1,
          version: job.board.version,
          seq: job.board.seq,
          provider,
        });
      }
      $("dialog").close();
      panel();
      stepTo(1);
    } catch (e) {
      $("msg").textContent = e.message;
      $("save").disabled = false;
    }
  };
}
function stat(label, value) {
  return (
    '<div class="line stat"><span class="fill">' +
    label +
    "</span><b>" +
    value +
    "</b></div>"
  );
}
function live() {
  const x = master(),
    m = mode === 2 ? other : motion,
    a = row(m, x.currentTime);
  if (!a) return;
  const n = a.f.length,
    k = ((selectedFace % n) + n) % n,
    blend = a.f[k]?.b,
    flow = a.m;
  let h =
    stat("采样时间", fmt(a.t)) +
    stat("身体 / 手 / 脸", a.p.length + " / " + a.h.length + " / " + n);
  if (flow)
    h +=
      stat("画面位移估计 · 横 / 纵", pct(flow[0]) + " / " + pct(flow[1])) +
      "<small>相对前次采样，主体运动也会影响估计。</small>";
  if (blend) {
    h += '<h3 class="block">面部 ' + (k + 1) + " · 动作系数</h3>";
    for (const [name, key] of Object.entries({
      抬眉: "browInnerUp",
      左眼闭合: "eyeBlinkLeft",
      右眼闭合: "eyeBlinkRight",
      张嘴: "jawOpen",
      左嘴角上扬: "mouthSmileLeft",
      右嘴角上扬: "mouthSmileRight",
    })) {
      const b = blend[key];
      h +=
        name +
        "　" +
        (b == null ? "未知" : pct(b)) +
        '<div class="bar"><div style="width:' +
        pct(b || 0) +
        '"></div></div>';
    }
  } else h += warn("本帧没有可靠的面部检测结果");
  if ($("live").innerHTML !== h) $("live").innerHTML = h;
}
function mismatch() {
  return (
    Math.abs(base.duration - child.base.duration) > 0.2 ||
    child.base.shots.length !== base.shots.length
  );
}
function faceDifference(t) {
  const a = row(motion, t),
    b = row(other, t);
  if (
    a?.f.length !== 1 ||
    b?.f.length !== 1 ||
    a.p.length > 1 ||
    b.p.length > 1
  )
    return null;
  const x = a.f[0],
    y = b.f[0];
  if (Math.hypot(x.x - y.x, x.y - y.y) > 0.15) return null;
  const measures = [
    ["垂眼", "eyeLookDown"],
    ["抬眼", "eyeLookUp"],
    ["闭眼", "eyeBlink"],
    ["嘴角", "mouthSmile"],
    ["张口", "jawOpen"],
  ];
  const score = (f, k) =>
    k === "jawOpen" ? f.b[k] : (f.b[k + "Left"] + f.b[k + "Right"]) / 2;
  return measures
    .map(([name, k]) => ({ name, d: Math.abs(score(x, k) - score(y, k)) }))
    .filter((x) => Number.isFinite(x.d))
    .sort((a, b) => b.d - a.d)[0];
}
function discrepancy(t, legs = false) {
  const left = row(motion, t),
    right = row(other, t);
  if (!left || !right) return;
  let max = 0,
    count = 0;
  for (const { k: a } of left.p) {
    const dist = (b) =>
      Math.hypot(
        a[5][0] + a[6][0] - b[5][0] - b[6][0],
        a[5][1] + a[6][1] - b[5][1] - b[6][1],
      ) / 2;
    const bs = right.p.map((p) => p.k).filter((b) => dist(b) < 0.12);
    if (bs.length !== 1) continue;
    const b = bs[0];
    for (const [i, j] of legs
      ? [
          [11, 13],
          [12, 14],
          [13, 15],
          [14, 16],
        ]
      : [
          [7, 9],
          [8, 10],
        ]) {
      if ([a[i], a[j], b[i], b[j]].some((p) => p[2] < 0.55)) continue;
      const angle = (k) =>
        Math.atan2(
          k[j][1] - k[i][1],
          ((k[j][0] - k[i][0]) * base.width) / base.height,
        );
      max = Math.max(
        max,
        (Math.acos(Math.cos(angle(a) - angle(b))) * 180) / Math.PI,
      );
      count++;
    }
  }
  return count ? Math.round(max) : null;
}
function diff() {
  const d = discrepancy(master().currentTime);
  const lower = discrepancy(master().currentTime, true);
  $("diff").innerHTML =
    stat("前臂最大方向差", d == null ? "未知" : d + "°") +
    stat("腿部最大方向差", lower == null ? "未知" : lower + "°");
}
function flags() {
  const peaks = [];
  for (const r of motion?.rows || []) {
    const d = discrepancy(r.t);
    const leg = discrepancy(r.t, true),
      face = faceDifference(r.t);
    if (d > 35) peaks.push([r.t, d, "前臂方向差约 " + d + "°"]);
    if (leg > 35) peaks.push([r.t, leg, "腿部方向差约 " + leg + "°"]);
    if (face?.d > 0.32)
      peaks.push([r.t, face.d * 100, face.name + "信号不同，检查表情时机"]);
  }
  const list = [];
  for (const p of peaks.sort((a, b) => b[1] - a[1]))
    if (!list.some((q) => Math.abs(p[0] - q[0]) < 1)) list.push(p);
  return (
    '<p class="muted">按肩部位置就近配对，比较前臂与腿部方向。仅在两侧都检测到单张相近位置的脸且未检测到多人时提示表情差异。换位、体型和遮挡会产生误报，未匹配不评分。</p><h3>建议人工复核</h3>' +
    (list
      .slice(0, 5)
      .sort((a, b) => a[0] - b[0])
      .map(([t, d, label]) => beat(t, label))
      .join("") || "暂无可定位的明显偏差，仍需人工核验。")
  );
}
window.onunhandledrejection = (e) => toast(e.reason.message);
let stage = 0,
  boardTimer,
  lockBoard = false;
const interpreting = new Set();
function entry(show) {
  $("create").hidden = !show;
  $("newJob").textContent = show ? "收起" : "＋ 新建复刻";
  if (show) {
    $("url").focus();
    window.scrollTo(0, 0);
  }
}
$("newJob").onclick = () => entry($("create").hidden);
function stepTo(target, scroll = true) {
  clearTimeout(boardTimer);
  const b = job.board;
  if (!b) return;
  if (target === 1 && !b.version) {
    $("edit").click();
    return;
  }
  if (target === 2 && !b.confirmed) {
    toast("请先逐张确认关键帧");
    return stepTo(1);
  }
  if (target === 3 && !child) {
    if (!b.confirmed) return toast("确认关键帧后，进入制作并导入成片");
    return $("output").click();
  }
  pause();
  stage = target;
  const isVideo = stage === 0 || stage === 3;
  $("videoGrid").hidden = !isVideo;
  $("board").hidden = isVideo;
  const titles = ["校对方案", "确认关键帧", "制作视频", "成片验收"];
  const done = [
    b.version > 0,
    !!b.confirmed,
    !!child && ready(child),
    !!child?.accepted,
  ];
  $("steps").innerHTML = titles
    .map(
      (s, i) =>
        '<button data-step="' +
        i +
        '" ' +
        (i === stage ? 'aria-current="step"' : "") +
        ' class="' +
        (done[i] ? "done" : "") +
        '"><i>' +
        (done[i] ? "✓" : i + 1) +
        "</i>" +
        s +
        "</button>",
    )
    .join("<span></span>");
  all("[data-step]").forEach((btn, i) => (btn.onclick = () => stepTo(i)));
  if (isVideo) {
    tab = stage === 3 ? 4 : 0;
    panel();
    switchMode(stage === 3 && r ? 1 : 0);
    $("guide").innerHTML =
      stage === 0
        ? '<div class="fill"><h2>先看建议方案，确定要换谁</h2><small>确认方案后，系统自动选帧、按时长和镜头数量生成 3–9 张新片样图，完成后在这里对照确认。</small></div><button class="primary" id="advance">' +
          (b.version ? "继续确认关键帧" : "校对方案") +
          " →</button>"
        : '<div class="fill"><h2>' +
          (child?.accepted
            ? "✓ 已验收此版"
            : "对照原片，检查表情、动作与镜头") +
          '</h2><small>点击时间点复核差异。需要修改可返回制作，旧版保留。</small></div><button id="againMake">返回制作</button>' +
          (ready(child)
            ? '<button id="accept" class="primary">' +
              (child.accepted ? "撤销验收" : "确认成片") +
              "</button>"
            : "");
    if ($("advance"))
      $("advance").onclick = () => (b.version ? stepTo(1) : $("edit").click());
    if ($("againMake"))
      $("againMake").onclick = () => stepTo(b.confirmed ? 2 : 0);
    if ($("accept"))
      $("accept").onclick = async () => {
        child.accepted = (
          await api("/accept/" + child.id, { accepted: !child.accepted })
        ).accepted;
        stepTo(3, false);
      };
  } else if (stage === 1) review();
  else production();
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
}
function source(f) {
  return media(job.id, "still-" + Math.round(f.at * 1000) + ".jpg");
}
function feedbackKey() {
  return "studio-feedback/" + job.id + "/" + job.board.version;
}
function feedbackPanel(b, pending) {
  if (b.confirmed || b.frames.some((f) => !f.images.length)) return "";
  const key = feedbackKey();
  const reading = interpreting.has(key);
  const history = b.feedback || [];
  return `<section class="feedback">
    <div class="feedbackTitle"><label for="feedback">补充修改意见</label><small id="scope">可指定第几张，通用要求会应用到全部样图。未提到的细节沿用当前样图。</small></div>
    <div class="feedbackRow">
      <textarea id="feedback" aria-describedby="scope" rows="2" maxlength="1000" ${reading || pending ? "disabled" : ""} placeholder="例如：第二张头再低一点，第三张眼神更坚定，第一张不动。">${esc(sessionStorage.getItem(key) || "")}</textarea>
      <button class="primary" id="applyFeedback" disabled>${reading ? "导演正在看图…" : pending ? "正在修改…" : "按意见修改"}</button>
    </div>
    <div id="feedbackError" role="alert"></div>
    ${b.direction ? "<details><summary>视觉导演 · 本轮修改依据</summary><p>" + esc(b.direction.diagnosis.replace(/^### ◆ GPT\s*/, "")) + "</p><small>" + esc(b.direction.plan) + "</small></details>" : ""}
    ${
      history.length
        ? "<details><summary>修改记录（" +
          history.length +
          "）</summary>" +
          history
            .slice()
            .reverse()
            .map(
              (h) =>
                "<p>" +
                esc(h.text) +
                "</p><small>" +
                h.notes
                  .map((note, i) =>
                    note ? "第" + (i + 1) + "张 · " + esc(note) : "",
                  )
                  .filter(Boolean)
                  .join("<br>") +
                "</small>",
            )
            .join("") +
          "</details>"
        : ""
    }
  </section>`;
}
function bindFeedback() {
  const field = $("feedback"),
    apply = $("applyFeedback");
  if (!field || field.disabled) return;
  const key = feedbackKey();
  field.oninput = () => {
    sessionStorage.setItem(key, field.value);
    apply.disabled = !field.value.trim();
    $("feedbackError").textContent = "";
  };
  field.oninput();
  field.onkeydown = (e) => {
    if (!e.isComposing && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      apply.click();
    }
  };
  apply.onclick = () =>
    change("feedback", -1, {
      text: field.value.trim(),
      provider: $("retryProvider").value,
    });
}
async function change(op, index, extra = {}) {
  if (lockBoard) return;
  const id = job.id,
    token = seq;
  const key = feedbackKey();
  const editing = op === "feedback";
  if (editing) {
    interpreting.add(key);
    review();
  } else lockBoard = true;
  try {
    const b = await api("/board/" + id, {
      op,
      index,
      version: job.board.version,
      seq: job.board.seq,
      ...extra,
    });
    if (editing) {
      interpreting.delete(key);
      sessionStorage.removeItem(key);
    }
    if (token !== seq) return;
    job.board = b;
    if (op === "confirm") stepTo(2);
    else if (stage === 1) review();
  } catch (e) {
    if (editing) interpreting.delete(key);
    if (token === seq && stage === 1) review();
    if (editing && token === seq && stage === 1 && $("feedbackError")) {
      $("feedbackError").textContent = e.message;
      $("feedback").focus();
    } else toast(e.message);
  } finally {
    if (!editing) lockBoard = false;
  }
}
function continuityPanel(b) {
  if (!(b.anchor >= 0)) return "";
  const ref = b.frames[b.anchor];
  const file = ref.images[ref.selected]?.file;
  if (!file) return "";
  const version = (b.looks || []).indexOf(file) + 1;
  const check = b.checks?.findLast(
    (c) =>
      c.anchor === b.anchor &&
      b.frames.every((f, i) => f.images[f.selected]?.file === c.files[i]),
  );
  const generating = b.frames.some((f) => f.busy);
  const label = generating
    ? "◷ 正在统一造型"
    : b.checking
      ? "◷ 正在逐张比对"
      : check?.pass
        ? "✓ 造型一致"
        : check
          ? "△ 造型需复核"
          : "当前组合尚未检查";
  const reason = generating
    ? "以定妆图统一五官、发型和服装，姿态和视线按各自原片保留。"
    : b.checking
      ? "正在核对脸型、帽沿、饰品和服装细节。"
      : check?.reason || "选图有变化，先前的检查结果仅适用于原组合。";
  return `<section class="continuity"><button class="lookThumb" data-view="${b.anchor}" aria-label="查看定妆图"><img alt="" src="${media(job.id, file)}"></button>
  <div class="fill"><strong>角色定妆${version ? " v" + version : ""} · 第${b.anchor + 1}张样图 v${ref.selected + 1}</strong>
  <span class="${check?.pass ? "status" : "tag"}">${label}</span>
  <p>${esc(reason)}</p></div>
  ${!b.confirmed && !b.checking && !generating && !check && b.frames.every((f) => f.images.length) ? '<button id="checkSet">检查一致性</button>' : ""}</section>`;
}
function review() {
  clearTimeout(boardTimer);
  const b = job.board,
    frames = b.frames,
    approved = frames.filter((f) => f.approved).length,
    missing = frames.filter((f) => !f.images.length && !f.busy).length;
  const rendering = frames.some((f) => f.busy);
  const pending = rendering || !!b.checking;
  const anchor = frames[b.anchor];
  const needsLook = anchor && !anchor.images.length;
  const retryLook = needsLook && anchor.error && !pending;
  const head = b.confirmed
    ? "关键帧已确认"
    : pending
      ? rendering
        ? "正在制作静态样图"
        : "正在检查角色一致性"
      : missing
        ? `为新片确认 ${frames.length} 张关键帧`
        : approved === frames.length
          ? "全部样图已通过"
          : "逐张检查新画面";
  const desc = retryLook
    ? `第 ${b.anchor + 1} 张定妆图失败。${anchor.error} 重试成功后会自动补齐缺图。`
    : pending
      ? "已自动提交，图片会陆续显示在原片旁边。可以切换项目，稍后回来确认。"
      : b.confirmed
        ? "确认图已随本版方案保存。重新编辑会暂停当前版本的打包。"
        : missing
          ? "可以批量补齐缺少的样图，也可以单张重做。已生成的图片会保留。"
          : "放大对照原片，确认保留的细节。需要调整时，在下方一次写完修改意见。";
  $("guide").innerHTML =
    `<div class="fill"><h2>${head} <em>${approved} / ${frames.length} 已确认</em></h2><small>${esc(desc)}</small></div><button id="back">返回方案</button><button class="primary" id="batch" ${pending ? "disabled" : ""}>${b.confirmed ? "进入制作 →" : pending ? (rendering ? "生成中…" : "检查中…") : retryLook ? "重试定妆并补齐样图" : missing ? "生成 " + missing + " 张样图" : approved === frames.length ? "确认并进入制作 →" : "检查下一张 →"}</button>`;
  const activeProvider =
    frames.find((x) => x.busy)?.provider ||
    frames.find((x) => x.provider)?.provider ||
    job.revisions.at(-1)?.provider;
  if (!b.confirmed) {
    $("back").insertAdjacentHTML(
      "afterend",
      '<select id="retryProvider" aria-label="出图方式">' +
        providerOptions +
        "</select>",
    );
    $("retryProvider").value = activeProvider === "codex" ? "codex" : "nano";
    $("retryProvider").disabled = pending;
  }
  $("back").onclick = () => stepTo(0);
  $("batch").onclick = () => {
    if (b.confirmed) return stepTo(2);
    if (missing) return generate(-1);
    if (approved === frames.length) return change("confirm");
    frameView(frames.findIndex((f) => !f.approved));
  };
  const rev = effectiveRevision(b);
  $("board").innerHTML =
    `<section class="brief"><div class="line"><b>方案 v${b.version}</b><span class="fill">${esc(rev.text.split("\n")[0])}</span><button id="modify">${b.confirmed ? "重新编辑样图" : "改方案或角色图"}</button></div>${rev.refs.length ? '<div class="line refs">' + rev.refs.map((x) => '<a target="_blank" href="' + media(job.id, x) + '"><img src="' + media(job.id, x) + '"></a>').join("") + "</div>" : ""}</section>
 ${continuityPanel(b)}
 ${feedbackPanel(b, pending)}
 <div class="cards ${base.height > base.width ? "portrait" : ""}">${frames
   .map((f, i) => {
     const pic = f.images[f.selected],
       waiting = needsLook && !pic && i !== b.anchor,
       state = waiting
         ? "◷ 等待定妆图"
         : !pic && f.error
           ? "△ 生成失败"
           : f.busy
             ? "◷ 制作与检查中"
             : f.approved
               ? "✓ 已确认"
               : pic
                 ? "待确认"
                 : "原片参考";
     return `<section><div class="line"><h3>0${i + 1}　${esc(f.label)}</h3><span class="fill"></span><span class="${f.approved ? "status" : "tag"}">${state}</span></div>
  <button class="picture ${pic ? "pair" : ""}" data-view="${i}"><span><img src="${source(f)}" alt="原片画面"><b>原片 · ${fmt(f.at)}</b></span>${pic ? '<span><img alt="新片静态样图" src="' + media(job.id, pic.file) + '"><b>样图 v' + (f.selected + 1) + "</b></span>" : ""}</button>
  <div class="line"><button data-at="${i}" class="small" ${b.confirmed || f.busy ? "disabled" : ""}>${fmt(f.at)}　换帧</button><span class="fill"></span><button class="small" data-big="${i}">放大查看 ↗</button></div>
  ${pic ? '<small class="modelLabel">' + esc(pic.source) + "</small>" : ""}<p>${esc(f.action)}</p><small>${esc(f.lock)}</small>
  ${pic?.audit && !f.busy ? `<div class="visualAudit ${pic.audit.pass ? "ok" : ""}"><strong>${pic.audit.pass ? "✓ 单张初检通过" : "△ 建议复核"} · ${esc(pic.audit.size || "尺寸未知")}</strong><br>${pic.audit.ratioOK === false ? "与原片比例不符。" : ""}${esc(pic.audit.reason.replace(/^### ◆ GPT\s*/, ""))}</div>` : ""}
  ${waiting ? `<small>等待第 ${b.anchor + 1} 张定妆图，统一人物造型。</small>` : f.error && !f.error.startsWith("定妆未完成") ? warn(f.error) : ""}
  <div class="cardFoot">${
    b.confirmed
      ? ""
      : f.busy
        ? "<progress></progress><small>可以先处理其他画面，后台会继续生成。</small>"
        : `
  <div class="line wrap">${retryLook && i === b.anchor ? '<button data-gen="-1">重试定妆并补齐样图</button>' : !waiting && (!pic || f.error) ? '<button data-gen="' + i + '">' + (f.error ? "重试此图" : "单张生成") + "</button>" : ""}<button data-up="${i}">导入样图</button>${pic ? '<button data-ok="' + i + '" class="' + (f.approved ? "" : "primary") + '">' + (f.approved ? "撤销确认" : "确认此图") + "</button>" : ""}</div>
  `
  }</div></section>`;
   })
   .join("")}</div>
 <p class="muted">修改时，Codex 会查看各组原片和选中样图，并在出图后复核。生成会使用所选工具的额度。静态图仅确认造型和构图，动作节奏以原片为准。</p>`;
  $("modify").onclick = () => (b.confirmed ? change("reopen") : edit(rev.text));
  function bind(key, fn) {
    all("[data-" + key + "]").forEach(
      (x) => (x.onclick = () => fn(Number(x.dataset[key]))),
    );
  }
  bind("view", frameView);
  bind("big", frameView);
  bind("gen", generate);
  bind("at", replaceTime);
  bind("ok", (i) => change("approve", i));
  bind("up", (i) => {
    const el = document.createElement("input");
    el.type = "file";
    el.accept = imageFormats;
    const token = seq;
    el.onchange = async () => {
      if (!el.files.length || token !== seq) return;
      const button = document.querySelector('[data-up="' + i + '"]');
      const revision = job.board.version,
        sequence = job.board.seq;
      if (button) {
        button.disabled = true;
        button.textContent = "正在导入…";
      }
      try {
        const { ref, converted } = await api("/ref/" + job.id, el.files[0]);
        if (token !== seq) return;
        if (
          job.board.version !== revision ||
          job.board.seq !== sequence ||
          lockBoard
        )
          return toast("样图已更新，请重新选择照片。");
        if (converted) toast("HEIC / HEIF 已在本机转为 JPG");
        await change("import", i, { ref });
      } catch (e) {
        toast(e.message);
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = "导入样图";
        }
      }
    };
    el.click();
  });
  bindFeedback();
  if ($("checkSet")) $("checkSet").onclick = () => change("checkSet");
  if (b.checking)
    all(
      "#board [data-at], #board [data-up], #board [data-gen], #modify",
    ).forEach((x) => (x.disabled = true));
  if (interpreting.has(feedbackKey())) {
    all("#board button, #guide button, #retryProvider").forEach(
      (x) => (x.disabled = true),
    );
  }
  if (pending) {
    const token = seq;
    const poll = async () => {
      if (token !== seq || stage !== 1) return;
      try {
        const fresh = (await api("/jobs/" + job.id)).board;
        if (token !== seq || stage !== 1) return;
        if (
          !lockBoard &&
          (fresh.version !== job.board.version || fresh.seq > job.board.seq)
        ) {
          job.board = fresh;
          return review();
        }
      } catch {}
      boardTimer = setTimeout(poll, 2400);
    };
    boardTimer = setTimeout(poll, 2400);
  }
}
function generate(i) {
  change("generate", i, {
    provider: $("retryProvider")?.value || "nano",
  });
}
function frameView(i, compare = false) {
  const b = job.board,
    f = b.frames[i],
    pic = f.images[f.selected];
  const before =
    pic?.parentFile ||
    (pic?.audit &&
      b.feedback?.findLast((h) => h.notes[i] === pic.note && h.time <= pic.time)
        ?.from[i]);
  const anchor = b.frames[b.anchor];
  const look = anchor && b.anchor !== i ? anchor.images[anchor.selected] : null;
  const previous = f.images.findIndex((x) => x.file === before);
  const img = (link, text) =>
    '<a href="' +
    link +
    '" target="_blank"><img src="' +
    link +
    '" alt="' +
    text +
    '"><small>' +
    text +
    " ↗</small></a>";
  modal(
    f.label + " · " + fmt(f.at),
    '<div class="enlarge">' +
      (compare === "look" && look
        ? img(
            media(job.id, look.file),
            "定妆 · 第" + (b.anchor + 1) + "张 v" + (anchor.selected + 1),
          )
        : compare === true && previous >= 0
          ? img(media(job.id, before), "修改前 v" + (previous + 1))
          : img(source(f), "原片")) +
      (pic ? img(media(job.id, pic.file), "样图 v" + (f.selected + 1)) : "") +
      "</div><p>" +
      esc(f.action) +
      " " +
      esc(f.lock) +
      '</p><div class="line wrap">' +
      (pic && !b.confirmed && !f.busy
        ? '<button class="primary" id="yes">' +
          (f.approved ? "撤销确认" : "确认此图") +
          "</button>"
        : "") +
      (previous >= 0
        ? '<button id="compareEdit">' +
          (compare === true ? "对比原片" : "对比修改前") +
          "</button>"
        : "") +
      (look && pic
        ? '<button id="compareLook">' +
          (compare === "look" ? "对比原片" : "对比定妆") +
          "</button>"
        : "") +
      '<button id="jump">回看原片</button>' +
      "</div>" +
      (b.confirmed || b.checking || f.busy || f.images.length < 2
        ? ""
        : '<div class="versionList line wrap" role="group" aria-label="选择样图版本">' +
          f.images
            .map(
              (x, k) =>
                `<button data-restore="${k}" aria-pressed="${k === f.selected}" ${k === f.selected ? "disabled" : ""}><img src="${media(job.id, x.file)}" alt="">${k === f.selected ? "✓ " : ""}v${k + 1}</button>`,
            )
            .join("") +
          "</div>"),
  );
  if ($("compareEdit"))
    $("compareEdit").onclick = () => frameView(i, compare !== true);
  if ($("compareLook"))
    $("compareLook").onclick = () =>
      frameView(i, compare === "look" ? false : "look");
  if ($("yes"))
    $("yes").onclick = () => {
      $("dialog").close();
      change("approve", i);
    };
  $("jump").onclick = () => {
    $("dialog").close();
    stepTo(0);
    seek(f.at);
  };
  all("[data-restore]").forEach(
    (el) =>
      (el.onclick = async () => {
        if (lockBoard) return;
        const token = seq;
        all("#content button").forEach((x) => (x.disabled = true));
        await change("pick", i, { pick: +el.dataset.restore });
        if (token === seq && $("dialog").open && el.isConnected) frameView(i);
      }),
  );
}
function replaceTime(i) {
  const f = job.board.frames[i];
  modal(
    "更换原片参考帧",
    `<video id="pickClip" muted playsinline controls src="${media(job.id, "preview.mp4")}"></video><p class="line"><button id="prevF">上一帧</button><span class="time" id="pos"></span><button id="nextF">下一帧</button></p><p>更换后仅此张需要重新出图并确认，旧版保留在项目里。</p><button class="primary" id="take">使用当前画面</button>`,
  );
  const clip = $("pickClip");
  clip.onloadedmetadata = () => (clip.currentTime = f.at);
  clip.ontimeupdate = () => ($("pos").textContent = fmt(clip.currentTime));
  for (const [key, dir] of [
    ["prevF", -1],
    ["nextF", 1],
  ])
    $(key).onclick = () => {
      clip.pause();
      clip.currentTime += dir / base.fps;
    };
  $("take").onclick = () => {
    clip.pause();
    $("dialog").close();
    change("at", i, {
      at: Math.max(
        0,
        Math.min(
          Math.round(clip.currentTime * 1000) / 1000,
          Math.floor((base.duration - 1 / base.fps) * 1000) / 1000,
        ),
      ),
    });
  };
}
function effectiveRevision(b) {
  const rev = job.revisions.at(-1);
  return b.direction
    ? { ...rev, text: b.direction.plan, refs: b.direction.refs }
    : rev;
}
function flowPanel(b) {
  const task =
    job.flow?.seq === b.seq && job.flow?.version === b.version
      ? job.flow
      : null;
  if (
    base.duration > 15 ||
    Math.min(base.width, base.height) / Math.max(base.width, base.height) < 0.54
  )
    return `<section class="autoFlow"><h3>分段制作 · ${b.frames.length} 张确认图</h3><p>一键制作适用于 15 秒以内的标准横竖屏。请下载制作包，按分段时间表在 Flow 制作。</p></section>`;
  const stopped = ["error", "paused"].includes(task?.status);
  const running = task && !stopped && task.status !== "done";
  const handoff = stopped && task.canContinue;
  const message =
    task?.status === "done"
      ? "成片已导入，可对照原片检查动作和表情。"
      : task?.message ||
        "自动选取静音原片和 3 张确认图，生成一条 720p 视频，合回原声后进入验收。";
  return `<section class="autoFlow"><div class="line wrap"><div class="fill" role="status"><h3>${running ? "◷ 制作中" : handoff ? "Ⅱ 已暂停 · " + esc(task.step || (task.url ? "核对上传进度" : "配置 Flow")) : stopped ? "△ 需要处理" : task ? "✓ 已带回成片" : "Google Flow · 原片编辑"}</h3><p>${esc(message)}</p></div>
 ${handoff ? '<button id="focusFlow">回到原 Flow 窗口 ↗</button>' : task?.url ? '<a target="_blank" rel="noopener" href="' + esc(task.url) + '">查看 Flow 项目 ↗</a>' : ""}
 <button id="autoFlow" class="primary" ${running ? "disabled" : ""}>${running ? "制作中…" : task?.status === "done" ? "查看成片 →" : task?.submitted ? "继续取回成片" : handoff ? "我已处理，继续 →" : stopped ? "重新准备" : "一键制作视频 →"}</button></div>
 ${
   handoff
     ? `<p>请先在原窗口处理提示，再点「继续」。工作台会核对已有素材，补齐后按下方预算自动提交。若上传失败，点「重试当前步骤」。</p>
 <div class="line wrap"><button id="retryFlow">重试当前步骤</button>${task.url ? '<button id="collectFlow">我已在 Flow 生成，仅取回成片</button>' : ""}<button id="restartFlow">重新准备</button></div>`
     : ""
 }
 ${task?.completed != null && (running || handoff) ? `<small>已加入提示词 ${task.completed} / 4 项素材</small>` : ""}
 ${running ? "<progress></progress>" : ""}
 ${!running && !task?.submitted && task?.status !== "done" ? `<div class="line wrap budgetRow"><label>单次上限 <input id="flowLimit" type="number" min="1" max="9999" step="1" required value="${task?.limit ?? 45}"> 点</label><span>Flow 预估用量超过上限或无法读取时，不提交。</span></div>` : ""}
 <small>${task?.price != null ? "Flow 预估 " + task.price + " 点。" : ""}${running ? "本次上限 " + (task.limit ?? 45) + " 点。" : ""}点数是 Google Flow 生成额度。上限只控制是否提交，账户余额和实际扣点以 Flow 为准。</small>
 <small>${b.frames.length > 3 ? "本次选取定妆图和时间分布最分散的两张，其他镜头写入动作提示，全部确认图保存在制作包中。" : ""}请保持 Chrome 的 Flow 窗口在前台。文件框由工作台自动填写，无需找文件。遇到登录或条款提示需自行处理。</small>
 ${task?.materialReady && stopped ? '<button id="locateMovie" class="small">在访达中显示静音原片 input.mp4</button>' : ""}</section>`;
}
function bindFlow(b) {
  const token = seq,
    id = job.id;
  if (!$("autoFlow")) {
    document.querySelector(".manualFlow").open = true;
    return;
  }
  if ($("locateMovie"))
    $("locateMovie").onclick = async () => {
      try {
        await api("/reveal-flow/" + id, { id: job.flow.id });
      } catch (e) {
        toast(e.message);
      }
    };
  if ($("focusFlow"))
    $("focusFlow").onclick = async () => {
      try {
        await api("/focus-flow/" + id, { id: job.flow.id });
      } catch (e) {
        toast(e.message);
      }
    };
  const sendFlow = async (e) => {
    const task =
      job.flow?.seq === b.seq && job.flow?.version === b.version
        ? job.flow
        : null;
    if (task?.status === "done") return load(id, 4, task.child);
    const action =
      { retryFlow: "retry", restartFlow: "restart", collectFlow: "collect" }[
        e.currentTarget.id
      ] || (task?.canContinue ? "continue" : undefined);
    if (
      action === "restart" &&
      !confirm(
        "将新建 Flow 项目并从头上传。如果已手动生成，请取消并选择仅取回成片。",
      )
    )
      return;
    if (
      action === "collect" &&
      !confirm("确认已在原项目点击生成？此后只取回成片，不再提交生成。")
    )
      return;
    if (
      action !== "collect" &&
      $("flowLimit") &&
      !$("flowLimit").reportValidity()
    )
      return;
    document
      .querySelectorAll(".autoFlow button")
      .forEach((x) => (x.disabled = true));
    try {
      const next = await api("/flow/" + id, {
        version: b.version,
        seq: b.seq,
        resume: !!task?.submitted,
        action,
        id: task?.id,
        updated: task?.updated,
        limit: $("flowLimit")?.valueAsNumber,
      });
      if (token !== seq) return;
      job.flow = next;
    } catch (e) {
      toast(e.message);
    }
    if (token === seq && stage === 2) production();
  };
  for (const name of ["autoFlow", "retryFlow", "restartFlow", "collectFlow"])
    if ($(name)) $(name).onclick = sendFlow;
  clearTimeout(boardTimer);
  if (
    job.flow?.seq !== b.seq ||
    ["done", "error", "paused"].includes(job.flow.status)
  )
    return;
  const poll = async () => {
    if (token !== seq || stage !== 2) return;
    try {
      const next = (await api("/jobs/" + id)).flow;
      if (token !== seq || stage !== 2) return;
      if (next?.status === "done") return load(id, 4, next.child);
      if (next?.updated !== job.flow.updated) {
        job.flow = next;
        return production();
      }
    } catch {}
    boardTimer = setTimeout(poll, 2500);
  };
  boardTimer = setTimeout(poll, 2500);
}
function production() {
  const b = job.board,
    rev = effectiveRevision(b);
  $("guide").innerHTML =
    '<div class="fill"><h2>样图已确认，制作视频</h2><small>原片控制表演，定妆图控制造型。</small></div><button id="back">查看关键帧</button>';
  $("back").onclick = () => stepTo(1);
  $("board").innerHTML =
    `${flowPanel(b)}<details class="manualFlow"><summary>手动制作与导入</summary><section class="produce"><div><h3>1　获取制作包</h3><p>包含 ${b.frames.length} 张确认图、原片静音片段、参考图和指令。</p><button class="primary" id="pack">下载制作包</button></div>
 <div><h3>2　前往 Google Flow</h3><p>解压后上传原片和参考图，粘贴指令并生成。此步需要手动操作。</p><button id="copy">复制指令</button> <a class="btn" href="https://labs.google/fx/tools/flow" target="_blank" rel="noreferrer">打开 Flow ↗</a></div>
 <div><h3>3　带回成片</h3><p>选择生成的视频，分析完成后进入同步对照。</p><button id="handoff">导入成片并验收 →</button></div></section></details>
 <section><h3>已确认的画面 · 方案 v${b.version}</h3><div class="enlarge">${b.frames.map((f) => '<a target="_blank" href="' + media(job.id, f.images[f.selected].file) + '"><img src="' + media(job.id, f.images[f.selected].file) + '">' + fmt(f.at) + "</a>").join("")}</div><details><summary>查看制作指令</summary><p>${esc(rev.text)}</p></details></section>`;
  bindFlow(b);
  $("handoff").onclick = () => $("output").click();
  $("copy").onclick = async () => {
    await navigator.clipboard.writeText(rev.text);
    toast("已复制 Flow 指令");
  };
  $("pack").onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "正在打包…";
    try {
      const p = await api("/pack/" + job.id, {
        version: b.version,
        seq: b.seq,
      });
      const link = document.createElement("a");
      link.href = p.url;
      link.download = "Flow-v" + b.version + ".zip";
      link.click();
      toast("制作包已准备好，下一步复制指令前往 Flow");
    } finally {
      btn.disabled = false;
      btn.textContent = "下载制作包";
    }
  };
}

load(location.hash.slice(1));
