#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DSH_HOME="$ROOT/.dsh"
DSH="$ROOT/node_modules/.bin/dsh"
if [[ ! -x "$DSH" ]]; then
  echo "缺少 $DSH，先在仓库根目录执行 pnpm install" >&2
  exit 1
fi

install_profile() {
  local name="$1"
  local template="$2"
  local dir="$DSH_HOME/profiles/$name"
  if [[ ! -f "$dir/package.json" ]]; then
    echo "初始化 profile ${name}（来自 ${template} 模板）"
    "$DSH" "$name" --from-default-profile "$template" --dump-config >/dev/null
  fi
  echo "安装官方 browser-use 到 ${name}"
  "$DSH" plugin --profile "$name" add \
    @deepseek-ai/dsh-browser-use@0.2.2-rc.5 \
    @deepseek-ai/dsh-experimental-browser-use-playwright-mcp@0.2.2-rc.5
}

install_profile publisher web
install_profile publisher-run headless

echo "profile 已就绪: $DSH_HOME/profiles/publisher"
echo "执行 profile 已就绪: $DSH_HOME/profiles/publisher-run"
