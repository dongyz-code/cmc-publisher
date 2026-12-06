# cmc-publisher

文章发布服务。和 `cmc-ai` 分开部署：这边负责把稿发到渠道，测量和内容资产库留在 CMC-AI。浏览器执行复用 DeepSeek Harness 的官方 browser-use。

接口形态和 CMC-AI 的 action 接口一致。`POST /api/publish-action`，请求体只有一个 action 键。成功响应是 `{ "data": { "<action>": ... } }`，失败响应是 `{ "error": { "code": 500, "msg": "..." } }`，HTTP 状态仍是 200。

## 准备

Node.js 24+，pnpm 12。工作区和 agent01 同一套：

- `apps/server`：发布服务 `@repo/server`，只提供接口，页面留在 CMC-AI
- `apps/types`：`@repo/types`
- `apps/tables`：`@repo/tables`
- `packages/configs`：`@repo/configs`，系统配置
- `packages/fastify`：`@repo/fastify`
- `packages/scripts`：格式化和 worktree 脚本

发布账号和任务存在 PostgreSQL。地址写在 `packages/configs/.conf/conf.json` 的 `pg` 里。DeepSeek 配置也写在这份文件，沿用 CMC-AI 的 `AI.deepseek` 结构：

```json
{
  "AI": {
    "deepseek": {
      "apiKey": "填写 DeepSeek API Key",
      "baseUrl": "https://api.deepseek.com/anthropic"
    }
  }
}
```

把 `AI` 合并进现有配置，保留 `pg` 和 `authorization` 等字段。`baseUrl` 可省略，默认使用上面的官方地址。地址路径包含 `/anthropic` 时使用 Messages 协议；其他地址使用 OpenAI Chat Completions 协议，支持复用 CMC-AI 的代理配置。也可用 `protocol: "anthropic"` 或 `"openai"` 显式指定。OpenAI 代理默认模型为 `deepseek-v4.1-flash`，可通过 `model` 修改。后端启动时读取配置，修改后需要重启。后端通过子进程环境将密钥传给 Harness，不需要额外设置环境变量。

## 初始化

```sh
pnpm install
pnpm harness:init
```

`harness:init` 准备两个 profile：

- `publisher`：Web UI，来自 web 模板
- `publisher-run`：接口执行，来自 headless 模板

两边都安装 `@deepseek-ai/dsh-browser-use@0.2.2-rc.5` 和 `@deepseek-ai/dsh-experimental-browser-use-playwright-mcp@0.2.2-rc.5`。浏览器组合在 `apps/server/harness/browser.cordis.yml`。Harness 的 profile 在 `apps/server/.dsh/`。

`publisher-run` 还会显式安装 `@playwright/mcp@0.0.80` 和本地登录插件 `@repo/dsh-playwright-secrets`，并按 Harness 的运行时依赖规则校验插件可加载、MCP CLI 可读。更新已有部署后也需要运行 `pnpm harness:init`；若提示「Harness 登录依赖未就绪」，重新执行初始化后再发起登录会话。

## 启动

```sh
pnpm dev
```

服务监听 `http://127.0.0.1:3090`。CMC-AI 调这个接口，本仓库没有管理端。

`/api` 除了登录和退出，要带登录 cookie，或第三方请求头 `Authorization: Basic base64(app-id:app-secret)`。人用的账号在 `authorization.admin`，第三方应用在 `authorization.apps`。`/auth` 给本机 Nginx 校验同一份 cookie，通过是 200，失败是 401。

```sh
curl -s -c /tmp/publisher.cookie http://127.0.0.1:3090/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"medomino","password":"<authorization.admin.password>"}'
```

一个渠道账号对应一份独立的 Chrome 用户目录和调试端口。`account.open` 打开它，发布任务通过 browser-use 的 attach 附着上去，不会和别的账号共用登录态。队列按账号串行：同一个账号有任务在执行时，它后面的任务继续排队；把 `PUBLISHER_QUEUE_CONCURRENCY` 调大之后，不同账号可以同时执行。

账号浏览器由 publisher 后端所在系统直接启动，自动搜索 Windows、macOS、Linux 和 WSL 中的 Chrome/Chromium 安装路径、`PATH` 和 Playwright 浏览器缓存。缓存默认位于 Linux/macOS 的 `~/.cache/ms-playwright` 或 Windows 的 `%LOCALAPPDATA%/ms-playwright`。WSL 后端使用 WSL 内可执行的 Linux Chrome/Chromium。账号登录由 CMC-AI 会话驱动；登录名、密码、手机号和验证码只在当前请求中短暂使用。扫码二维码和手机确认状态由 publisher 返回 CMC-AI。

```sh
curl -s -b /tmp/publisher.cookie http://127.0.0.1:3090/api/publish-action \
  -H 'content-type: application/json' \
  -d '{"account.create":{"name":"知乎主号","channel":"知乎","brand":"品牌"}}'
```

```sh
curl -s -b /tmp/publisher.cookie http://127.0.0.1:3090/api/publish-action \
  -H 'content-type: application/json' \
  -d '{"create":{"account_id":"<account_id>","title":"标题","original_content":"正文"}}'
```

`create` 只保存草稿。`publish` 才入队，`submit: true` 才允许真正发布。账号的 `login_status` 还是 `unknown` 时，执行前先用 Harness 看一眼当前浏览器：不是已登录后台，任务改成 `login_required`，这篇和这个账号后面排队的任务都不发。已经是 `login_required` 时，`publish` 直接返回这个状态，不再入队。CMC-AI 按这个状态发飞书。人在发布机上重新登录后，调用 `account.check`；返回 `ready` 再重新 `publish`。`queue` 查看正在执行和排队的任务。

Harness 自己的 Web UI：

```sh
pnpm harness:dev
```

默认 `http://127.0.0.1:3080`。需要扫码或验证码时用这个界面接手。
