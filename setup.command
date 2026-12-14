#!/bin/zsh
set -eu
cd "${0:A:h}"
umask 077
export PATH="$HOME/.local/bin:$HOME/Library/pnpm/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
for tool in uv node ffmpeg ffprobe swiftc curl; do
  command -v "$tool" >/dev/null || { echo "请先安装 $tool，详见 README.md"; exit 1; }
done
node -e 'if(Number(process.versions.node.split(".")[0])<24) throw Error("需要 Node.js 24 或更高版本")'
mkdir -p .data/studio/jobs
envdir=.data/studio/env
if [[ ! -x "$envdir/bin/python" ]]; then uv venv --python 3.11 "$envdir"; fi
uv pip install --python "$envdir/bin/python" -r requirements.txt
swiftc lib/video-ocr.swift -o .data/studio/ocr
"$envdir/bin/python" studio/assets.py "$@"
echo '安装完成，运行 ./studio/start.command 启动。'
