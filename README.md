# Video Remake Studio · 视频复刻工作台

在 Mac 上用浏览器拆解短视频、审阅改编方案、对照关键帧，再把成片和原片放到同一条时间线上检查。适合舞蹈、表情表演和剧情片段的角色替换与镜头复盘。

本地分析可以独立使用。云端编导、图片生成和 Google Flow 制作均为选配，仓库不提供账号、额度或本地视频生成大模型。

## 快速开始

以 Apple Silicon Mac 为目标环境。需要 macOS 的 Vision、ImageIO 和 Swift 编译工具，Node.js 24 或更高版本、uv、FFmpeg 和 ffprobe。尚未适配 Windows、Linux 或 Intel Mac。

已安装 Homebrew 的用户可按需安装依赖。首次运行 `xcode-select --install` 时，等系统安装完成再继续。

```sh
xcode-select --install
brew install node uv ffmpeg
git clone https://github.com/qinwanjie/video-remake-studio.git
cd video-remake-studio
./setup.command --omni
npm start
```

打开 [本地工作台](http://127.0.0.1:5187/)。按 Ctrl+C 停止前台服务。也可以下载 [发布包](https://github.com/qinwanjie/video-remake-studio/releases/latest)，解压后在项目根目录执行最后两条命令。只用本地视频时，省略 `--omni`。

安装脚本会创建 Python 3.11 虚拟环境，编译文字识别程序，下载并校验分析模型。首次安装需要网络，失败后可以重新运行。启动服务无需安装 npm 依赖。

- 已安装 Google Chrome 时，可用 `./studio/start.command` 在后台启动并打开页面。日志在 `.data/studio/server.err` 和 `.data/studio/server.log`。
- 端口被占用或同时运行多个副本时，执行 `STUDIO_PORT=5197 npm start`，访问 `http://127.0.0.1:5197/`。不同副本的项目记录相互独立。

## 第一次试用

1. **导入**。选一段有权使用的本地视频，建议先用十秒左右的短片。支持最长 3 分钟、小于 400 MB 的文件。保留默认高精度选项，首次试用可以先不开启 Codex。
2. **校对方案**。查看镜头切点、画面文字、音轨、肢体骨骼、手势和面部表情。填写改编目标，明确需要保留的动作、机位、视线和节奏。
3. **确认关键帧**。工作台取 3、时长除以 5 秒后向上取整、有效镜头数三者的最大值，最多展示 9 张。可替换时间点、上传角色参考图、导入样图或选用云端生成。切换历史样图不会复制版本。逐张核对后确认整组。
4. **制作视频**。在「手动制作与导入」中下载 ZIP，包含静音视频片段、已确认的关键帧、分析结果和制作指令。可在外部制作并导入成片，或另行配置 Flow 自动化。
5. **成片验收**。同步播放原片和成片，检查动作变化、镜头时机及表情差异。检测数据只辅助定位，遮挡、快速动作和多人交叉可能导致误判，最终效果由人确认。

高精度模式按源帧率检测，每秒最多 60 次，并在动作、表情或切镜变化处自适应选帧。关闭后每秒最多检测 4–8 次。分析密度和人工审阅的图片数是两个独立设置。

## 选配能力

| 能力 | 配置与限制 |
| --- | --- |
| 视频链接 | `./setup.command --omni` 下载 [OmniGet CLI](https://github.com/OpenSelena/libreget/releases/tag/v0.16.6) 的 macOS arm64 版本，也可用 `OMNIGET_BIN` 指定可执行文件的绝对路径。支持尝试解析抖音、B 站、小红书、YouTube、TikTok 和 Instagram 的 HTTPS 公开链接。受平台限制时请导入本地文件。 |
| 编导与审图 | 安装并登录 Codex CLI。默认调用 `codex`，可设置 `CODEX_BIN`、`CODEX_MODEL`。AI 编导、修改意见拆解、样图复核和跨帧一致性检查会按操作发送相关文本和图片。 |
| 样图生成 | 在方案页选择支持图片生成的 Codex 或 Antigravity CLI。后者默认使用 `~/.local/bin/agy`，可设置 `AGY_BIN` 和 `AGY_MODEL`。实际可用模型、权限与费用取决于本机登录账号。HEIC 和 HEIF 参考照片在本机转换为 JPG。 |
| 本地语音转写 | 在虚拟环境中安装 mlx-whisper 并预先缓存下方模型。缺少转写环境时仍可分析画面。 |
| 单帧选区分割 | 另行在本项目虚拟环境安装 PyTorch 和 [SAM 2](https://github.com/facebookresearch/sam2)，再运行 `./setup.command --sam` 下载 SAM 2.1 Tiny 权重。该参数只安装权重。 |

可选语音转写使用默认 Hugging Face 缓存目录。下载模型需要联网。

```sh
uv pip install --python .data/studio/env/bin/python mlx-whisper==0.4.3
.data/studio/env/bin/python -c 'from huggingface_hub import snapshot_download; snapshot_download("mlx-community/whisper-large-v3-turbo")'
```

### Google Flow 自动化（实验性）

需要已登录 Flow 的 Google Chrome、macOS 辅助功能和自动化权限，以及本机已有的 `~/.local/bin/agent-desktop`。仓库不附带这个桌面控制程序。缺少依赖时可直接使用手动制作包。

- 自动模式用于 15 秒以内、比例受支持的横竖屏片段。长视频请用分段制作包。
- 启动后会操作 Chrome、使用剪贴板、上传静音原片及选定参考图，并尝试从默认下载文件夹取回成片。请保持对应 Chrome 窗口在前台。遇到登录、条款或确认提示时，在原窗口处理后回工作台继续。
- 默认单次上限 45 点，可在提交前调整。估价无法读取或超过上限时暂停提交。实际扣点以 Flow 为准。已提交的任务优先继续取回，避免重复生成。
- 页面布局、语言、模型和下载设置的变化可能中断自动化。若已在 Flow 生成，先核对原项目，再使用「仅取回成片」或手动导入。

## 数据与第三方组件

服务只监听本机回环地址，没有多用户鉴权。请勿将端口开放到公网。原片、参考图、转写、姿态与面部数据、提示词、日志及生成记录保存在 `.data/studio/`，已由 Git 忽略。分享项目时请检查制作包内容，避免泄露人物和素材信息。

使用本地文件、关闭编导、手动导入样图和成片即可走本地流程。选择链接解析、云端生成或 AI 审图前，请确认有权处理相关作品、肖像及声音，并了解对应服务的数据处理方式和费用。

安装脚本从上游获取 MediaPipe、OpenMMLab 的 YOLOX 和 RTMW 等模型，来源及 SHA-256 见 [studio/assets.py](studio/assets.py)。第三方程序、模型与服务分别适用其自身许可和条款。本仓库未随附第三方模型、个人素材或登录信息。

## 开发和测试

```sh
npm test
npm run test:local
```

第一条检查选帧、生成接口、Flow 操作交接和修改意见处理，使用模拟服务。第二条需先完成安装，使用 FFmpeg 临时生成测试视频，在隔离目录检查高精度分析、HEIC 转换、样图确认及制作包下载。默认测试端口为 15187，可用 `TEST_PORT` 修改。两项测试均不会提交真实生成任务。

服务入口为 [studio/server.mjs](studio/server.mjs)，页面位于 [studio/index.html](studio/index.html) 和 [studio/app.js](studio/app.js)。分析脚本为 `analyze.py`、`motion.py` 和 `adaptive.py`，关键帧与制作流程分别从 `frames.mjs` 和 `flow.mjs` 开始。
