# CMC-AI 被动会话登录实施方案

范围：用户始终在 CMC-AI 操作；支持平台提供的账号密码、手机验证码和扫码登录；滑块验证码首期不支持。普通图片验证码是否支持作为独立分支，不伪装成短信登录成功。会话与平台登录态保存在 cmc-publisher 的发布机浏览器中。

相关调研：[五个平台登录流程](channel-login-flows.md)、[联动登录范围分析](cmc-ai-linked-login.md)。本方案不表示实现或真实账号验收已经完成。

## 目标交互

CMC-AI 是被动的登录会话面板，不要求用户先判断应走密码、短信还是扫码。用户只点一次“登录”；publisher 按平台当前页面自动推进，必要时才向 CMC-AI 请求用户介入：有已保存凭证时先尝试密码；缺少/拒绝密码时才请求密码；到短信页时请求一次短信并暂停，CMC-AI 再收集验证码回传；到扫码页时请求 CMC-AI 展示二维码，用户用指定 App 扫描后 publisher 继续检查手机确认、账号选择和最终身份。滑块及首期不支持的挑战明确停止。只有目标身份核验和后台可用检查完成才返回 `ready`。

“打开发布机浏览器”作为后台操作，不让远程用户操作 WSL 窗口或连接 Chrome 调试地址。

## 结构

```mermaid
sequenceDiagram
    actor U as 用户
    participant C as CMC-AI 页面
    participant A as CMC-AI 后端
    participant P as cmc-publisher
    participant B as 账号专属浏览器
    U->>C: 点登录
    C->>A: start(account_id)
    A->>P: 代理请求（Basic 凭证只在服务端）
    P->>B: 打开入口、识别页面、按状态机自动推进
    P->>B: 有保存密码时填写并提交
    opt 缺少密码、短信码、扫码或人工确认
      P-->>C: required_action、session_id、当前状态/二维码
      C-->>U: 仅展示 publisher 请求的输入或操作
      U->>C: 提供被请求的密码/验证码或手机扫码确认
      C->>A: respond(session_id, pending_request_id)
      A->>P: 原样转回当前待处理输入
      P->>B: 执行单次动作并继续自动推进
    end
    C->>A: 轮询 status
    A->>P: 读取会话状态
    P->>B: 被动观察认证结果和账号身份
    P-->>C: ready 或需要人工处理的具体阶段
```

浏览器驱动只在 cmc-publisher 内使用 Playwright/CDP，调试端口继续绑定发布机 localhost，绝不让 CMC-AI 浏览器或公网直接连 CDP。登录表单输入、点击、取二维码是确定性的平台适配动作，不交给 DeepSeek Harness/LLM规划。当前 `account.login` 只开入口、`account.check` 才启动模型观察，拆分后它们不再承担表单自动化。

## API 草案

CMC-AI 保留 `/publish-proxy/action`，继续做权限检查并在服务端转发。不要从浏览器暴露 publisher Basic 凭证。

| Action                     | 用途                                                                                | 关键响应                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `account.login.start`      | 创建短期会话、打开正确入口、自动推进当前页面并尝试已保存凭证                        | `session_id`、`stage`、`required_action`；需人介入时返回 pending request 和界面所需数据 |
| `account.login.respond`    | 回传 publisher 当前请求的密码、短信码、账号选择或人工确认；必须匹配 pending request | 单次动作后的新阶段或下一项请求；CMC-AI 不自行选择方式                                   |
| `account.login.refresh-qr` | CMC-AI 响应 publisher 的过期/刷新请求后，为当前会话取新二维码                       | 新二维码版本、生成时间、指定扫码 App                                                    |
| `account.login.status`     | 只读会话状态与二维码版本                                                            | `stage`、提示、状态时间；ready 时包含实际平台身份与核验依据                             |
| `account.login.cancel`     | 结束会话并清除临时敏感状态                                                          | 已取消；不得关闭其他账号浏览器                                                          |

除 `start` 外，写动作均携带 `account_id`、`session_id`、`expected_stage`、`version`、`idempotency_key`。CMC-AI 也可以发送 GET/status 形式的只读查询。建议统一响应：

```json
{
  "session_id": "随机且不可预测的ID",
  "status": "active",
  "stage": "request_code",
  "version": 4,
  "required_action": "provide_code",
  "pending_request_id": "request-3",
  "message": "短信已由发布机请求，请输入收到的验证码",
  "scan_app": null,
  "qr": null,
  "account_identity": null,
  "updated_at": "2026-12-05T12:00:00Z",
  "expires_at": "2026-12-05T12:30:00Z"
}
```

`required_action` 由 publisher 页面识别决定，可为 `none | provide_password | provide_code | scan_qr | confirm_on_phone | select_account | unsupported_challenge | refresh_qr`。CMC-AI 只渲染 publisher 当前请求，不自行判断/预选登录方式。一次只显示 publisher 当前的 `required_action` 和取消操作；`respond` 必须带 `pending_request_id`，缺少有效待处理请求时拒绝。

敏感输入只出现在对应 `respond` 请求体，不出现在响应、持久化会话状态、查询参数或日志。HTTP 响应只包含执行到当前暂停点的快照，不挂起等待用户；publisher 的会话 worker 负责在 server 侧推进与等待。

这些 action 可按仓库单 action envelope 分成多个 API，也可合并成带严格 `action` 联合类型的 endpoint。无论命名如何，publisher 都要校验 session 绑定的 `account_id`、阶段和版本。

## 会话与状态

发布服务维护短期登录会话。建议增加 PostgreSQL 登录会话表，记录账号 ID、随机 session ID、渠道、自动推进的当前阶段、pending request ID、版本、创建/更新时间、过期时间、二维码版本/生成时间/扫码 App、可安全回显的身份观察结果。对每个账号只允许一个活动登录会话，并用事务锁/唯一活动约束序列化写动作。不得存密码或短信码。

CMC-AI 弹窗关闭、刷新或用户重登后，用 `account_id` 查询当前活动会话并显示其当前步骤；接口不是重新执行上一步。服务进程重启后可恢复非敏感会话元数据，再通过浏览器当前页面只读核验阶段；状态无法确认就标记会话失效并让用户重新开始，不能猜测恢复。会话过期清理只作废登录流程，不删账号浏览器已经建立的平台登录态。

CMC/A API 返回结构化阶段，建议至少包括：

`preparing`、`auto_password`、`request_credentials`、`request_code`、`request_captcha`、`waiting_qr_scan`、`waiting_phone_confirm`、`select_account`、`checking_identity`、`unsupported_challenge`、`account_setup_required`、`ready`、`failed`、`expired`、`cancelled`。用户输入验证码是 pending request，不另建 `enter_code` 平台状态。

队列仍只认 `login_status=ready`。`login_block` 可暂时兼容旧列表，但不再用于表达完整会话阶段。短信频控、凭证错误、网络错误、滑块挑战不能都归为“需要重新登录”。

## 停止与恢复规则

**CMC-AI 是被动的登录会话面板，publisher 是唯一登录状态机。** 用户不先选方式，也不主动点“发送短信”；CMC-AI 只显示 publisher 当前 pending request，收集所需信息并回传。publisher 的服务端会话 worker 负责自动推进和等待，HTTP API 只返回当前快照；轮询只读状态，不重复平台动作。

把 `stage` 与会话生命周期分开：`status` 是 `active | ready | failed | cancelled | expired`；`stage` 表示当前自动步骤或等待阶段。`active` 会话可处在等待人工响应的暂停点，等待不等于失败。publisher 每次只发一个 pending request；CMC-AI 根据它被动渲染所需输入、扫码二维码或确认提示，不根据页面自行猜下一步。

| 当前步骤                           | 什么时候停止本次后端工作                                       | CMC-AI 显示/允许的动作                                      | 什么时候恢复，以及恢复后下一步                                                                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preparing`                        | 打开平台页并识别当前步骤；有已存密码时转自动密码阶段           | 显示“正在检查账号”                                          | 已登录候选→`checking_identity`；需要用户输入/扫码时 publisher 创建对应请求；未知页停止                                                                                          |
| `auto_password`                    | publisher 用该账号已存密码最多提交一次并观察结果               | 显示“正在验证账号”                                          | 成功候选→`checking_identity`；短信→publisher 自动请求一次短信后转 `request_code`；密码缺失/被拒→`request_credentials`；扫码→`waiting_qr_scan`；手机确认→`waiting_phone_confirm` |
| `request_credentials`              | 页面需要密码，但账号没有已存密码或密码被拒                     | CMC-AI 提示缺失/拒绝原因并请求凭证，不让用户选登录方式      | 用户回传后 publisher 绑定 pending request 提交一次，然后继续识别实际页面                                                                                                        |
| `request_code`                     | publisher 自动请求短信并获平台受理后暂停，创建 pending request | CMC-AI 主动提醒短信已请求并收集短信码，不显示获取验证码按钮 | 用户回传后 publisher 提交一次；错误/过期则重发输入请求；限频时显示原因                                                                                                          |
| `request_captcha`                  | publisher 发现短信前置图形码，或遇到首期不支持 challenge       | 显示确切的暂不支持原因，不显示无效输入框                    | 不支持时停止当前 session；滑块不绕过                                                                                                                                            |
| `waiting_qr_scan`                  | publisher 识别真实登录二维码并发出 `scan_qr` request           | 显示二维码、扫码 App、生成时间                              | 用户扫码后 publisher 观察确认/选号状态并自动继续，不重新询问登录方式                                                                                                            |
| `waiting_phone_confirm`            | publisher 观察到手机确认待处理                                 | 提醒用户在指定手机 App 确认                                 | publisher 继续观察，转账号核验或下一个 pending request                                                                                                                          |
| `select_account`                   | 平台要求选账号，publisher 停止自动选择                         | 只有安全可区分时请求用户确认目标账号，否则提醒在手机端选择  | 用户响应后 publisher 执行该次选择并核对身份                                                                                                                                     |
| `qr_expired`                       | publisher 检测到过期并创建刷新 request                         | 显示 publisher 请求刷新二维码                               | CMC-AI 响应该 pending request 后 publisher 为同会话取新码                                                                                                                       |
| `checking_identity`                | 页面看起来已进入后台，但身份和可用性尚未通过只读核验           | 显示“正在确认账号”                                          | 自动执行有限只读检查；身份匹配且目标后台可用→`ready`；平台账号不匹配→`failed` 或 `select_account`，不能静默切换                                                                 |
| `unsupported_challenge`            | 发现滑块、未支持图形码、额外验证或未知页面，立即停止交互动作   | 显示具体挑战、可选“重新开始”/关闭；不显示可重复提交按钮     | 首期不在同一会话尝试绕过。若平台允许用户在手机端完成且页面能明确恢复，可由用户点“我已完成，继续检查”；否则结束为 `failed`，用户修复/改变平台状态后重新 `start`                  |
| `ready`                            | 身份、后台可用性都通过并持久化                                 | 显示成功、平台身份和检查时间；关闭                          | 终态；重新登录需新会话。账号关闭/重建浏览器或身份配置变更需重新验证，不能复用本次 session                                                                                       |
| `failed` / `cancelled` / `expired` | 明确错误、用户取消或会话过期                                   | 显示原因、重新开始按钮                                      | 新的 `start` 创建新 session；旧 session 的提交、轮询、二维码刷新均拒绝，不能续用旧结果                                                                                          |

恢复的统一规则：CMC-AI 在创建会话时收到 `session_id`。每个 respond/refresh/status/cancel 都必须带它；respond 还带 `pending_request_id` 和版本。publisher 原子校验 `session_id + account_id + pending_request_id + stage/version`，过期或重复请求返回当前状态而不是再次提交。自动提交已存密码、自动请求短信和提交 CMC-AI 回传验证码都设幂等键，防止网络重试造成重复动作。

### 轮询、等待和过期

- `waiting_qr_scan`、`waiting_phone_confirm`、`checking_identity` 才轮询；建议前端每 2 秒读一次 `status`，活动会话最多 10 分钟无操作，绝对时限建议 30 分钟。具体 TTL 可在首轮真机测试后调整。
- 等待态不启动模型，不保持 HTTP 请求，不持有 Node 进程内互斥锁；浏览器进程和服务端登录会话继续存活。poll 请求设置短超时。
- 图片/滑块挑战、页面崩溃、网络错误时停止自动轮询并返回可读原因；网络恢复后允许同 session 只读 status，写操作仍需阶段/版本匹配。
- 用户关闭 CMC 弹窗：默认不等于取消登录。会话和浏览器继续存活至 TTL，便于重开弹窗后按账号恢复当前 publisher 请求。弹窗提供明确“取消登录”动作；取消后作废 session，但保留已打开浏览器及平台已建立的会话。
- QR 刷新由 publisher 检测过期并创建 request；CMC-AI 只响应该 request。每次返回 `qr_version`、生成时间和 `scan_app`；新版本到达时前端立即替换图片，失败/检查报错则清空旧图并显示非二维码状态。

前端不使用一串互斥 `v-if` 拼所有表单，而是按 `required_action` 渲染一个当前表单/按钮；可展示渠道流程说明，但状态与操作由 API 返回。请求进行中禁用相同动作；“取消”除外，但取消后仍等 publisher 确认会话作废再关窗。

## 凭证、短信与扫码边界

- 密码和短信码只通过已授权 CMC 页面 → CMC-AI 服务端 → publisher 的 HTTPS 请求传递，在一次动作内存中短暂使用；不写任务/结果文件、不进模型上下文、不写日志、不回传数据库。请求体与错误堆栈必须脱敏。
- 账号表已有 `login_name/password` 字段。publisher 优先用当前账号已保存凭证；密码被拒或未设置时才向 CMC-AI 请求本次密码输入。密码/短信码只给确定性浏览器适配动作，绝不交给 Harness。不得把凭证原样回显或保存在登录会话中。
- publisher 到达短信页时自动触发一次“获取验证码”，只有平台确认已受理后才向 CMC-AI 请求用户提供短信码；按账号/手机号限频并对自动动作使用幂等键，不能因轮询/网络重试重复发送。CMC-AI 不显示“获取验证码”按钮。
- 二维码只从当前账号登录会话的真实登录组件提取，裁剪后返回，不以页面任意二维码代替。附平台、要求的扫码 App、版本、生成时间。二维码过期时 publisher 发出刷新请求，CMC-AI 被动响应后 publisher 在同一会话取新码并作废旧版本。
- 登录检查失败要清除 CMC 页面当前二维码/状态快照或标成旧版本，不能继续显示为有效。
- 当前用户授权及账号操作权限沿用 CMC `/publish-proxy/action` 的权限校验；CMC 后端保存 publisher Basic 凭证。加会话 TTL、同账号互斥和每个动作的幂等/版本校验。

## 五个平台首期适配范围

| 平台           | 首期方式                               | 特殊分支                                                                                                                                                                                        |
| -------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 头条号         | 手机/邮箱密码、短信、今日头条 App 扫码 | 如需手机绑定、媒体资料或认证，返回 `account_setup_required`；不把 `/profile_v4/` HTTP 200 当成功                                                                                                |
| 抖音创作者中心 | 手机密码、短信、抖音 App 扫码          | 首期只支持“创作者”，MCN 暂不开放或需另行验收；滑块返回 `unsupported_challenge`                                                                                                                  |
| 微信公众号     | 邮箱/微信号密码、微信扫码              | “扫码成功”还要等手机确认及选择公众号；另有短信验证时作为登录后的验证步骤，不虚构独立短信登录方式                                                                                                |
| 百家号         | 百度账号密码、短信、百度 App 扫码      | 自动展开百家号登录弹窗；商业账号首期不支持；Passport 成功后还要检查百家号入驻/状态。发布仍暂停                                                                                                  |
| 搜狐号         | 邮箱/手机号密码、手机号短信            | 手机短信前可出现图形码。若首期只排除滑块但支持普通字符图形码，可在 CMC 显示图形码并由人输入；若图形码不在首期，则该轮返回 `unsupported_challenge`，不发送短信。微信/QQ/微博第三方授权首期不支持 |

每种方式都是独立分支。平台未显示或未经验证的登录方式不应由 UI 推断或强行显示。

## 分阶段交付

1. **先修安全和结果语义。** 移除“打开浏览器就沿用旧 ready”的返回；自动推进登录启动为未确认状态；检查/身份变化会失效 ready；结果保存观察到的真实平台身份和时间。登录会话期间阻止队列领取该账号。
2. **实现 publisher 主动请求与 CMC 被动 UI。** CMC 不提供方式选择；根据 `required_action` 显示被请求的密码/验证码输入、二维码或手机确认说明。实现按账号恢复会话、pending request、轮询、取消、重复动作保护。
3. **实现确定性浏览器适配。** 按页面自动识别密码、短信、二维码及中间页：已有密码只尝试一次；短信页请求短信并暂停；扫码页取码并暂停；确认后自动继续。遇到未知 DOM/滑块立即安全停止。每步捕获无敏感信息的页面诊断。
4. **按平台逐项接入。** 先头条/抖音主流三方式，再微信扫码/密码和手机确认，最后百家号/搜狐及其图形码限制。每条方式独立灰度，不以一个平台跑通代替全部平台通过。
5. **真人测试账号验收和发布。** 每平台测试密码、短信、扫码各自实际提供的分支；覆盖错误密码、验证码过期/限频、二维码刷新、手机确认、错误账号、滑块、不支持页面和服务重启。每个验收记录平台、账号身份（脱敏）、分支和结果。

## 主要验收条件

- 远程用户仅用 CMC-AI 就能发起、输入、提交和看见步骤；无需操作发布机窗口或开放 Chrome 调试口。
- 页面不会展示推广二维码；提示准确说明应使用的手机 App。
- CMC-AI 不要求用户先选择密码/短信/扫码；由 publisher 检测页面并请求相应输入或扫码。
- CMC-AI 不显示主动选择方式或发送短信按钮；publisher 检测到短信页后只请求一次，平台受理后 CMC-AI 才请求用户提供短信码。
- publisher 优先尝试账号已保存密码；密码提交后按实际下一步前进，绝不预设它代表登录成功。
- 手机扫码、确认和账号选择分阶段显示；二维码过期可明确刷新。
- 滑块和其他未支持挑战返回明确停止状态，不无限重试、不冒报 ready。
- 只有实际账号身份符合该账号配置且目标管理后台可用，数据库才写 `ready`；旧身份或旧二维码不会被沿用。
- 登录活动与发布队列、浏览器关闭/删除、其他登录动作互斥，过期 session 请求被拒绝。
- 日志、任务文件、结果文件和错误消息中不出现密码、短信码、Cookie 或 publisher Basic 凭证。

## 不在首期范围

远程桌面/浏览器画面串流、模型代替用户判断登录方式、短信自动重试、自动解滑块、人机验证绕过、百度商业账号、MCN 登录、搜狐第三方授权。遇到范围外步骤保留当前账号登录窗口（由会话状态控制），报告原因并提供人工后续安排。
