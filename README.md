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

发布账号和任务存在 PostgreSQL。地址写在 `packages/configs/.conf/conf.json` 的 `pg` 里，不写进环境变量。API key 仍放在服务目录：

```sh
cp apps/server/.env.example apps/server/.env
```

## 初始化

```sh
pnpm install
pnpm harness:init
```

`harness:init` 准备两个 profile：

- `publisher`：Web UI，来自 web 模板
- `publisher-run`：接口执行，来自 headless 模板

两边都安装 `@deepseek-ai/dsh-browser-use@0.2.2-rc.5` 和 `@deepseek-ai/dsh-experimental-browser-use-playwright-mcp@0.2.2-rc.5`。浏览器组合在 `apps/server/harness/browser.cordis.yml`。Harness 的 profile 在 `apps/server/.dsh/`。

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
