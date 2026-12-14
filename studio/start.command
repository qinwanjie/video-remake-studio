#!/bin/zsh
cd "${0:A:h}/.." || exit 1
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/Library/pnpm/bin:$PATH"
url=http://127.0.0.1:${STUDIO_PORT:-5187}/
if [[ ! -x .data/studio/env/bin/python ]]; then
  echo "请先在项目根目录执行 ./setup.command"
  exit 1
fi
studio_ready() {
  curl --noproxy '*' --max-time 2 -sf "$url" | grep -q '视频复刻 · Video Remake Studio'
}
if curl --noproxy '*' --max-time 2 -s -o /dev/null "$url" && ! studio_ready; then
  echo "端口已被其他应用使用，请指定另一个 STUDIO_PORT。"
  exit 1
fi
if ! studio_ready; then
  mkdir -p "$PWD/.data/studio"
  if ! command -v node >/dev/null; then
    echo "找不到 Node.js，请检查工作台运行环境。"
    exit 1
  fi
  nohup "$(command -v node)" "$PWD/studio/server.mjs" </dev/null >>"$PWD/.data/studio/server.log" 2>>"$PWD/.data/studio/server.err" &!
  pid=$!
  for attempt in {1..50}; do
    studio_ready && break
    sleep .2
  done
  if ! studio_ready; then
    echo "工作台未能启动，请查看 .data/studio/server.err"
    exit 1
  fi
  if kill -0 "$pid" 2>/dev/null; then echo "$pid" > "$PWD/.data/studio/server.pid"; fi
fi
if [[ "$1" != "--no-open" ]]; then open -a "Google Chrome" "$url"; fi
