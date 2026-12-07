#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Git Bash 的 /d/... 路径不能作为 pnpm file: 依赖；转成 Windows 盘符路径。
if command -v cygpath >/dev/null 2>&1; then
  ROOT="$(cygpath -m "$ROOT")"
fi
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

echo "安装 publisher-run 登录结果适配器（凭证输入使用官方 Playwright MCP secrets）"
"$DSH" plugin --profile publisher-run add \
  @playwright/mcp@0.0.80 \
  "file:$ROOT/harness-plugins/dsh-playwright-secrets"

echo "校验 publisher-run 的登录依赖"
node --input-type=module - "$DSH_HOME/profiles/publisher-run" "$ROOT/package.json" <<'NODE'
import { accessSync, constants } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const importPath = (filePath) => import(pathToFileURL(filePath).href);
const require = createRequire(join(process.argv[2], 'package.json'));
// Harness supplies host peer dependencies through its runtime resolver.
const serverRequire = createRequire(process.argv[3]);
const installAnchor = serverRequire.resolve('@deepseek-ai/dsh/package.json');
const hostRequire = createRequire(installAnchor);
const { Context } = await importPath(hostRequire.resolve('@deepseek-ai/cordis'));
const { createRuntimeResolution, loadProfileDirectory, PluginPackages } =
  await importPath(hostRequire.resolve('@deepseek-ai/dsh-app-boot'));
const profile = loadProfileDirectory('dsh', process.argv[2], installAnchor);
const resolution = await createRuntimeResolution({ installAnchor, profile });
const ctx = new Context();
try {
  await ctx.plugin(PluginPackages, { resolution });
  await importPath(require.resolve('@repo/dsh-playwright-secrets'));
} finally {
  await ctx.fiber.dispose();
}
const manifest = require.resolve('@playwright/mcp/package.json');
accessSync(join(dirname(manifest), 'cli.js'), constants.R_OK);
NODE

echo "profile 已就绪: $DSH_HOME/profiles/publisher"
echo "执行 profile 已就绪: $DSH_HOME/profiles/publisher-run"
