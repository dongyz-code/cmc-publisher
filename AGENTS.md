# cmc-publisher

CMC-AI 的客户内容发布服务。稿件发到渠道账号；页面、总表和民福康留在 CMC-AI。

## 布局

- 客户内容的账号、任务、队列和渠道提示词在 `apps/server/src/hooks/customer-content/`。浏览器附着和任务文件也在这个目录的 `harness/`。
- 渠道账号登录在 `apps/server/src/hooks/channel-login/`。探活、`login_required` 和停队列在这里。
- 渠道规则写在 `hooks/customer-content/channels/`，随任务文件交给浏览器执行。
- 路由按 agent01：`router/routes-one` 汇总，`router/register` 挂载。`/api/auth/login` 和 `/api/auth/logout` 以外的 `/api` 要带登录 cookie，或第三方的 `Authorization: Basic base64(app-id:app-secret)`。应用写在 `authorization.apps`。
- 系统配置读 `packages/configs` 的 `getSysConf()`。库只用 PostgreSQL。
- `apps/server/AGENTS.md` 是浏览器执行时的站立规则。任务写在 `apps/server/tasks/`，结果写在 `apps/server/results/`。截图和其他临时文件写在 `apps/server/static/temp/`。

## 登录

人在发布机上登录渠道，逻辑在 `hooks/channel-login/`。服务不输入密码、不填验证码、不切换账号。`login_status` 不是 `ready` 时不发布；该账号已排队的任务一并停下。重新登录只在确实要重新登录时做。
