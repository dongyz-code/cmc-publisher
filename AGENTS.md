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

CMC-AI 发起账号登录会话；所有平台页面观察和认证交互由 Harness AI 在账号专属浏览器中完成。publisher 只编排登录会话、传递当前步骤所需的用户输入、校验结构化结果并维护登录状态。二维码和手机确认状态返回 CMC-AI。图片验证码或滑块出现时保持账号浏览器打开，等人在当前窗口完成后继续核对。未知页面或身份不匹配时结束会话并说明原因。认证输入不得写入应用日志、任务文件或结果文件。

`login_status` 只有核对目标平台身份和管理后台后才可设为 `ready`。登录活动中的账号不参与任务队列；非 `ready` 状态不能发布。
