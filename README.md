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

一个渠道账号对应一份独立的 Chrome 用户目录和调试端口。`account.open` 打开它，发布任务通过 browser-use 的 attach 附着上去，不会和别的账号共用登录态。队列默认最多同时执行 3 个不同账号的任务，可通过 `PUBLISHER_QUEUE_CONCURRENCY` 覆盖；同一个账号仍然串行。

浏览器渠道发布失败或执行异常时，任务按原协议记录错误，浏览器保留现场等待人工处理，该账号暂停接收新任务，其他账号继续执行。服务重启也保留这些窗口。处理后调用 `account.close` 关闭浏览器并解除暂停；如需重新登录，完成登录并核对为 `ready` 后再继续。成功任务会先关闭浏览器，再结束任务并释放账号；清理和发布后配额同步失败不改写已确认的发布结果。登录失效、额度用完仍沿用原有回队逻辑，提交状态不确定时禁止自动回队。

账号浏览器由 publisher 后端所在系统直接启动，自动搜索 Windows、macOS、Linux 和 WSL 中的 Chrome/Chromium 安装路径、`PATH` 和 Playwright 浏览器缓存。缓存默认位于 Linux/macOS 的 `~/.cache/ms-playwright` 或 Windows 的 `%LOCALAPPDATA%/ms-playwright`。WSL 后端使用 WSL 内可执行的 Linux Chrome/Chromium。账号登录由 CMC-AI 会话驱动；登录名、密码、手机号和验证码只在当前请求中短暂使用。扫码二维码和手机确认状态由 publisher 返回 CMC-AI。

短信发送前保留用户确认：平台页面已指定绑定手机号时，登录会话返回 `stage: "confirm_sms"`、`required_action: "confirm_sms"`。CMC-AI 显示“确认发送验证码”按钮，不显示手机号输入框；用户确认后，调用 `account.login.respond`，携带当前 `account_id`、`session_id`、`pending_request_id`、`version` 和 `confirmed: true`，无需传 `value` 或 `login_name`。后端才让 Harness 点击一次发送，确认发送成功后转为 `provide_code`。只有平台需要填写或选择手机号时才返回 `provide_phone`，沿用 `value` 提交手机号；已有发送成功提示或倒计时时不重复发送。

自有站正文保留上游 HTML 的标题层级和样式，不再将 `h1`～`h6` 转为普通段落。`.docx` 上传时用纯 JavaScript 的 Mammoth 在入队阶段提取标题、段落、列表和表格 HTML，并按文件哈希缓存，后续渠道共用；不要求安装 LibreOffice。PDF、旧版 `.doc` 和含图片的 DOCX 仍走原文件读取流程。

自有站发布不启动、附着或关闭账号浏览器。已有 HTML/文本稿直接从正文匹配疾病库；Word/PDF 的排版恢复由 Harness 阅读原稿，整理结果缓存到 `data/prepared/`，同一任务重试时复用，稿件或疾病库变化后失效。提交走后台 API，每次请求超时 30 秒；只读查询的网络错误或临时服务错误最多恢复一次，新增及上架只发送一次，写入后无法确认结果时报告“提交状态不确定，需人工核对；不要重试”。已有同标题记录时停止，不自动覆盖或接管该文章。当前没有对自有站整条链路做真实耗时压测，首次 Word/PDF 的 AI 阅读时间仍然存在。

公开发布得到平台受理回执后，任务以 `reviewing` 状态和已有文章链接写入任务记录；`export.tasks` 将该状态和链接提供给 CMC-AI 现有轮询，内容资产可以即时更新，无需新增回写接口。publisher 当前不再跟踪平台后续审核状态。审核中的任务不能删除或重试，并计入当日发布额度。任务执行只返回回执或已知文章 ID 对应的链接，不访问公开链接。草稿保存成功仍为 `success`。

每日额度按北京时间统计每篇任务最后一次尝试，包含失败的发布尝试；同一任务当天重试只算一篇，并以最后一次所用账号归属。尝试记录单独保存，只有明确因额度不足且平台确认未提交的尝试才退款。账号登录检查未通过时不记发布尝试。`quota_remaining` 继续作为预估值，并由平台页面实际显示值矫正。

Word/PDF 排版较慢的根因是 Harness 同时承担文件读取、结构恢复、视觉核对和疾病匹配；历史日志显示一次 Word/PDF 处理超过 2 分钟。现在 `.docx` 在入队时用 Mammoth 转成结构化 HTML 和纯文本并按文件哈希缓存，后续渠道复用结果；含图片的文档暂回退原文件流程，待统一图片上传后再接入。Mammoth 保留语义结构，不承诺逐像素还原分页、页眉页脚和浮动对象。PDF 和旧版 DOC 暂保留原文件转换路径。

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
