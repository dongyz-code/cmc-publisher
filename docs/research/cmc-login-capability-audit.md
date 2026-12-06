# CMC-AI 主流程与发布机登录能力核对

> 范围更新：用户随后明确要求 CMC-AI 密码、短信、扫码联动，滑动验证码可暂不支持；CMC-AI 作为被动面板，publisher 自动尝试已存密码并仅在需要用户时请求输入/扫码。此范围不要求远程桌面；最新交互和恢复状态以[被动联动登录实施方案](cmc-ai-login-implementation-plan.md)为准。本文关于当前代码尚未打通联动的事实仍适用。

核对日期：2026-12-05（Asia/Shanghai）。只读源码和运行隔离测试，不调用登录接口、不操作真实账号。范围为 CMC-AI 发布账号页面、客户端 API、服务端代理，以及 publisher 登录检查、浏览器和相关存储。结论针对当前工作区，不代表线上已部署。

## 结论

**主流程留在 CMC-AI 可以支撑“CMC 管理账号和任务，人在发布机登录，CMC 查看并检查状态”的分工；目前不能支撑“用户只打开远程 CMC 页面，就能完成所有渠道登录”。** 后者缺少登录方式选择、官方页面交互、验证码/安全验证操作和二维码刷新能力，而且项目明确要求凭证在发布机由人填写。CMC 可以作为控制入口，但发布机浏览器仍是登录操作界面。

本地人工流程在源码中已连通，但暂不能称为完成真实账号端到端验证。上线前最需要处理的是旧 `ready` 的信任边界、目标账号身份确认、检查/编辑/取任务之间的竞争；不需要为了这些问题先重建一套登录架构。

## 证据成熟度

| 层次             | 本轮确认内容                                                                                                                                                                                                                                                                                                                           | 不能据此宣称的内容                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 当前未提交实现   | publisher HEAD `88dae04`，CMC-AI HEAD `ba3656ac0`；`git status --short` 显示两仓工作区均有改动。CMC 的 `hooks/publish/`、`publish-accounts/`、`publish-transport.ts`、`publish-proxy/`、发布类型目录是未跟踪文件；publisher 的 `flow.ts`、`browser.ts`、`activity.ts` 及测试是未跟踪文件，`login.ts`、`check.ts`、类型和存储是修改文件 | 不能将这些能力描述为已提交版本或线上能力                                                 |
| 先前公开页面实测 | 五平台匿名入口、登录方式和公开脚本已核对；[已有流程研究第 5 行](channel-login-flows.md#L5) 明确没有填凭证、发验证码、扫码或提交登录                                                                                                                                                                                                    | 没有完成真实账号的登录后身份读取、安全验证及账号选择验证                                 |
| 本轮隔离测试     | publisher `flow.test.ts`、`browser.test.ts` 共 9 项通过，覆盖状态解析、预期身份不匹配、进程内锁、模拟浏览器导航                                                                                                                                                                                                                        | 模拟 WebSocket/结果 JSON 不等同于实际 Chrome、Harness、代理、平台登录完成                |
| 本轮 CMC 测试    | `node apps/server/verify/publish-ui.test.cjs`：10 项中 9 过、1 失败；失败为 `mounted.state.submitCode is not a function`，源码测试仍调用旧验证码函数，见 [测试第 109 行](/root/coding/cmc-ai/apps/server/verify/publish-ui.test.cjs:109)                                                                                               | 不能报告当前登录 UI 测试全通过；此失败首先说明测试落后，不能直接推导当前人工 UI 失效     |
| 运行中状态       | 本轮未连接实际服务、未读取账号数据库或在用浏览器、未检查部署产物                                                                                                                                                                                                                                                                       | 服务是否加载当前代码、配置凭证和网络是否可用、图形桌面是否可见、真实账号是否正确均未确认 |

## 已有链路如何支撑主流程

1. CMC 账号列表有创建、编辑、登录、检查、打开/关闭浏览器、批量检查及导出入口，见 [账号页第 122 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/index.vue:122)。`LoginFlow` 挂载时调用 `account.login`，之后由用户手动 `account.check`，见 [登录窗第 81 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:81)。这属于已写出的工作区代码。
2. 客户端将 action 送到 `/publish-proxy/action`，解析统一响应后保留 action map，见 [use-publisher.ts 第 17 行](/root/coding/cmc-ai/apps/client/src/hooks/publish/use-publisher.ts:17)。CMC 服务端检查发布管理权限，再代理到 publisher 的 `publish-action`，见 [代理路由第 13 行](/root/coding/cmc-ai/apps/server/src/router/routes/publish-proxy/index.ts:13)、[权限检查第 7 行](/root/coding/cmc-ai/apps/server/src/hooks/publish-proxy.ts:7)。
3. publisher 地址和 Basic 凭证由 CMC 服务端配置读取；HTTP 错误、无效信封和 publisher 业务错误能传回，不把 axios 完整错误对象带出，见 [transport 第 17 行](/root/coding/cmc-ai/apps/server/src/hooks/publish-transport.ts:17)。代理 action 超时设为 30 分钟，客户端 axios 也为 30 分钟；登录检查自己的 Harness 超时为 90 秒，未见这里存在必然的 30 秒代理截断，见 [代理路由第 19 行](/root/coding/cmc-ai/apps/server/src/router/routes/publish-proxy/index.ts:19)、[axios 第 99 行](/root/coding/cmc-ai/apps/client/src/plugins/axios/index.ts:99)、[check.ts 第 31 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/check.ts:31)。网络及配置可用性未实测。
4. `account.login` 打开可见 Chrome，复用账号独立目录，唤起现有平台页；Chrome 调试端口只绑定发布机 `127.0.0.1`，见 [login.ts 第 42 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/login.ts:42)、[browser-account.ts 第 95 行](/root/coding/cmc-publisher/apps/server/src/hooks/customer-content/harness/browser-account.ts:95)。这能支持发布机本人操作，不能使 CMC 浏览器自动获得桌面交互能力。
5. `account.check` 用唯一任务/结果 ID 做一次观察，禁止填凭证、导航、刷新、反复等待；解析结果后写账号状态。缺少结果、执行失败、无效身份都会报错，不伪造成功或读旧结果，见 [check.ts 第 20 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/check.ts:20)、[flow.ts 第 12 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/flow.ts:12)。
6. 队列选号要求 `login_status='ready'`；失败结果包含“需要重新登录”时账号改为 `login_required`，任务回队。这能阻止该账号后续取任务，见 [tasks.ts 第 748 行](/root/coding/cmc-publisher/apps/server/src/store/tasks.ts:748)、[hold.ts 第 30 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/hold.ts:30)。是否识别成这句仍依赖发布观察结果，规则见 [服务器 AGENTS.md 第 6 行](/root/coding/cmc-publisher/apps/server/AGENTS.md:6)。

## 远程仅使用 CMC 的具体阻碍

| 必要动作                              | 当前能力及缺口                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 打开真正登录表单、选择登录方式        | 后端仅导航/唤起页面，不点登录按钮或方式；CMC 没有这些控件。搜狐首页、百家号落地页还需人点击真正登录入口，见 [流程研究第 25 行](channel-login-flows.md#L25)、[流程研究入口表](channel-login-flows.md#L11) 和 [browser.ts 第 49 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/browser.ts:49)                                                                                                       |
| 密码、短信/邮箱验证码、滑块或图形验证 | UI 明确要求直接在发布机填写；`submitCode` 后端直接报人工操作提示。旧 API 名称存在不代表功能存在，见 [LoginFlow 第 20 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:20)、[login.ts 第 70 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/login.ts:70)                                          |
| 扫码及手机确认                        | CMC 仅展示检查时可选截图。若发布机已经出现真正登录二维码且手机能完成后续步骤，部分场景可远程辅助扫码；这不保证五个平台都能从初始页走到结束，见 [LoginFlow 第 24 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:24)、[flow.ts 第 27 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/flow.ts:27) |
| 二维码过期或选择账号、绑定/入驻       | 二维码刷新仍要求在发布机；检查禁止导航/刷新/操作账号选择。扫码确认与选择账号也被合并到粗粒度状态，见 [LoginFlow 第 25 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:25)、[flow.ts 第 14 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/flow.ts:14)                                           |

因此可以在 CMC 明确标注“到发布机完成登录”，保持现有系统边界。如果产品确实要求远程操作，应先定义获授权的发布机桌面访问方式；单加二维码展示、轮询或验证码输入框不能补齐现有平台流程。此处是能力判断，不建议本轮实现远程桌面或自动代填。

## 本地流程仍需补齐的边界

### 1. `ready` 可能来自旧观察，不能被称为刚刚验证成功

`loginAccount` 即使刚重新打开浏览器，也根据查询到的旧 `account.login_status` 返回 `ready`，没有调用当前页面检查，见 [login.ts 第 60 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/login.ts:60)。UI 收到后显示“已确认当前渠道后台和账号身份”，且隐藏弹窗内检查按钮，见 [LoginFlow 第 16 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:16)、[第 38 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:38)。列表通常只对非 `ready` 显示登录入口，但状态可在打开弹窗前后变化，API 也可单独调用，见 [账号页第 130 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/index.vue:130)。

关闭/重开浏览器只更改浏览器字段，不失效登录状态；`login_checked_at` 没有被用于选号有效期判断，见 [tasks.ts 第 501 行](/root/coding/cmc-publisher/apps/server/src/store/tasks.ts:501)、[第 748 行](/root/coding/cmc-publisher/apps/server/src/store/tasks.ts:748)。发布前 `holdIfNotReady` 对 `ready` 立即放行，见 [hold.ts 第 20 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/hold.ts:20)。平台过期通常能在发布时被拦住，但不能据此保证旧会话仍属于预期账号。

最小建议：打开窗口仅报告“窗口已打开/尚未重新检查”；保留检查按钮。先定义何时要求一次当前会话检查（如浏览器重建、身份配置变更、明确过期），让旧 `ready` 与新检查的语义一致，不凭打开动作宣布成功。

### 2. “看见一个身份”与“确认目标账号”仍有差别

结果解析要求 `ready` 必须携带非空 `account_identity`，有预设身份时做 trim 后精确匹配，这是已有保护。但 `login_identity` 是选填，可用昵称也可用 ID；为空时任意非空观察身份都可通过。解析随后丢弃实测身份，数据库只保存状态、步骤和检查时间，没有保存这次看到的身份或错误说明，见 [flow.ts 第 36 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/flow.ts:36)、[类型第 22 行](/root/coding/cmc-publisher/apps/types/src/publish-action.d.ts:22)、[tasks.ts 第 111 行](/root/coding/cmc-publisher/apps/server/src/store/tasks.ts:111)、[第 524 行](/root/coding/cmc-publisher/apps/server/src/store/tasks.ts:524)。账号编辑器也把 ID 和昵称放在同一个选填输入项，见 [AccountDialog 第 57 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/AccountDialog.vue:57)。

最小建议：真实账号样本先确认各平台可稳定读取的身份字段；至少把本次观察身份回显给人确认并保留，不把昵称天然视作稳定 ID。保持备注与平台身份分离。当前修改预期身份会置 `unknown`，这是已有正确行为，见 [tasks.ts 第 484 行](/root/coding/cmc-publisher/apps/server/src/store/tasks.ts:484)。

### 3. 状态能停队列，但不足以准确解释各平台步骤

两仓类型目前都只有 `unknown/ready/login_required` 与 `password/sms/qr/captcha`，见 [publisher 类型第 9 行](/root/coding/cmc-publisher/apps/types/src/publish-action.d.ts:9)、[CMC 类型第 5 行](/root/coding/cmc-ai/packages/types/src/publish/index.d.ts:5)。扫码后手机确认被归入 `qr`，账号选择归入 `password`。网络、模型和页面读取错误走抛错，没有被误写成需要重登；但若此前数据库是 `ready`，检查失败也会保留旧值，见 [flow.ts 第 15 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/flow.ts:15)、[check.ts 第 56 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/check.ts:56)。

最小建议：保留发布门槛的简单状态，补足能解释“等待手机确认/账号选择/身份不匹配/检查失败”的步骤或原因，并让 UI 同时显示最近检查时间与错误。不要把所有失败都写成 `login_required`，也不要把旧状态显示成当前观察结论。数据库现在不存 `error_message`，关闭弹窗后不能从列表还原完整原因。

### 4. 二维码目前是手动观察的快照

登录打开时删除旧二维码并返回 `qr_image:null`；检查前再次删除旧图，只有检查识别为 `qr` 时才读文件返回。检查提示“可截图”，没有图也可返回 `qr`。这防止直接复用上次磁盘图，但没有版本、截图时间、有效期、过期状态，也没有自动刷新/轮询，见 [login.ts 第 57 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/login.ts:57)、[check.ts 第 23 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/check.ts:23)、[第 60 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/check.ts:60)。

CMC 检查失败只写 `error`，没有清掉已展示的 `qrImage`；新检查进行期间也保留旧图，所以旧快照仍可能显示。成功响应则会按新内容清掉图，见 [LoginFlow 第 62 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:62)、[第 94 行](/root/coding/cmc-ai/apps/client/src/views/demo/components/aio-data/views/content-effectiveness/views/publish-accounts/components/LoginFlow.vue:94)。

最小建议：标注“某次检查取得的截图”、检查失败时清除或明确停用旧图；二维码过期刷新继续交给发布机人工。不要将所有含二维码的页面都识别成登录，已有研究列出了搜狐官方服务码和百家号推广码反例。

### 5. 并发保护范围有限

- 已有同进程、同账号的 `login`/`runLoginCheck` 互斥，完成或异常时释放；单元测试覆盖该互斥。它不是跨进程数据库锁，见 [activity.ts 第 3 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/activity.ts:3)、[flow.test.ts 第 43 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/flow.test.ts:43)。
- `checkAccount` 在加锁前读账号、查运行任务，且 `applyLoginCheck` 在 `runLoginCheck` 释放锁后执行；编辑账号没有用这个锁。检查进行时修改预期身份，旧检查可能按旧身份通过并覆盖编辑时写的 `unknown`。这是代码可见的竞争窗口，未做真实并发复现，见 [check.ts 第 47 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/check.ts:47)、[account.ts 第 91 行](/root/coding/cmc-publisher/apps/server/src/hooks/customer-content/account.ts:91)。
- `hasRunningTask` 是一次查询；`claimNext` 不看登录锁，仍可领取 `ready` 账号，见 [login.ts 第 32 行](/root/coding/cmc-publisher/apps/server/src/hooks/channel-login/login.ts:32)、[tasks.ts 第 748 行](/root/coding/cmc-publisher/apps/server/src/store/tasks.ts:748)。登录打开后锁立即释放，人可能还在操作，但队列没有人工操作占用期；旧 `ready` 会加大这个风险。
- 关闭/删除仅先执行 `assertLoginIdle`，打开浏览器没有同锁；锁检查与后续 await 不组成原子操作，见 [account.ts 第 127 行](/root/coding/cmc-publisher/apps/server/src/hooks/customer-content/account.ts:127)、[第 139 行](/root/coding/cmc-publisher/apps/server/src/hooks/customer-content/account.ts:139)。

最小建议：先把同账号的“读取配置→检查→条件写回”包在一致的保护范围内，写回前确认预期身份/配置未变；人工登录时避免账号被队列占用，取任务也遵守同一占用判断。是否需要跨进程锁以实际部署进程数为依据，不能因为本地 Set 测试通过就宣称全局互斥。

## 下一步最低验证清单

1. 修正当前 UI 旧测试，使之验证“人工完成后再次 check 返回 ready”，验证检查失败后的旧二维码处理；不恢复服务端代填验证码。
2. 先用一个授权测试账号完成 CMC→代理→发布机可见窗口→人工操作→只读身份检查；记录实际身份字段、错误分支、图形桌面和代理超时行为。其他平台分别验证，百家号仍保持暂停发布。
3. 验证旧 `ready` 重开浏览器、预期身份变更中检查、检查与取任务并发三条边界；确认不会把未经当前身份核验的账号交给队列。
4. 再将结论升级为“真实账号端到端可用”。当前证据足够支持现有分工方向，不足以支持“远程 CMC 独立完成所有登录”或“线上已经验证”。
