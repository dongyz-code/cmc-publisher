# 方案

人只使用 CMC-AI。发布机上的 cmc-publisher 不提供页面，只提供 `POST /api/publish-action`。浏览器、登录态和发布执行留在发布机。稿件、判重、总表、民福康整理表留在 CMC-AI。

两边用导出的数据对接。CMC-AI 来拉，本服务不推送，不发飞书，也不做别的通知。飞书同步整个环节不在本服务。

不做质检。后台复核只保留发布成功前的那一次精确标题核对（写在渠道提示词里）；批量回查、状态回填、对账都是 CMC-AI 的事。本服务只把每次执行的标准样例给全（见文末），CMC-AI 照样例对接。

## 整体

系统里有两条路，都在发布机上，彼此独立运行。

**账号**负责把一个渠道号登录好，并维持「现在能不能发」这个结论。没有稿也可以登录。

**发布**负责把待发稿排进队列，到真正打开发布页时，从已经登录的号里挑一个来发。发布不登录，也不改账号档案。它只读 `login_status`。不是 `ready` 的号不会被选中。

```text
CMC-AI                              发布机 127.0.0.1:3090
稿件池、判重、总表、民福康整理表
        |  建档 / 登录 / 交验证码
        |  入队（渠道、品牌、稿，无账号）
        |---------------------------------->  账号
        |                                    用户目录 + login_status
        |                                         ^
        |                                    发布（只选 ready 的号）
        |<----------------------------------  export.accounts
        |<----------------------------------  export.tasks
        总表按实际用的账号入账
```

一次业务从整体上看是这样：

1. CMC-AI 收稿、判重。人确认这篇要发，并定渠道和品牌。此时还没有账号。
2. CMC-AI 把这篇交进发布队列。当天发不完也先排着。民福康的稿也走同一个入队接口，但不进浏览器队列（见「民福康」一节）。
3. 发布要发出去时，才在同渠道、同品牌、已经 `ready`、今天还有额度的号里挑一个。
4. 这个号的浏览器被找回或拉起，再探一次登录，然后按渠道规则填编辑器并提交。
5. 结果写回任务。CMC-AI 拉走导出，只有成功才按这次实际用的账号写入总表。
6. 号若掉登录，发布把这篇放回队列，账号这条路去重新登录。登录好之前，这个号不再被挑。

搜狐一篇在总表记两行（www + 手机搜狐），自有站一篇记七个域名，都是 CMC-AI 入表时展开。浏览器只发一次。民福康不走本服务，完全在 CMC-AI 侧处理。

## 账号

一个账号是 `publish_account` 的一行，加上只属于它的 Chrome 目录 `data/browsers/<account_id>/`。同一渠道、同一品牌、同一名称只有一条。新号用新目录，不复用别的号的目录（Cookie 混用会串号）。同一目录同时只开一个浏览器。多个浏览器同时开会报系统资源不足，起号要错开。

目录里是 Cookie 和本地存储。关掉浏览器不删目录，下次用同一份目录打开，登录态还在。Cookie 不进数据库，也不出现在导出里。

库里另外记着怎么连上这个进程：

| 字段                      | 作用                                    |
| ------------------------- | --------------------------------------- |
| `browser_pid`             | 当前进程                                |
| `debug_port`              | 9300–9399 里分配的调试端口              |
| `endpoint`                | `http://127.0.0.1:<port>`，只在本机使用 |
| `login_status`            | 上次探活的结论，不是 Cookie             |
| `login_block`             | 还差什么才能变成 `ready`                |
| `login_name` / `password` | 代填用。只在这次登录时读出，不写日志    |

找回浏览器只认这条记录和这份目录，不认桌面上别的窗口。

| 看到的情况                                        | 动作                                                   |
| ------------------------------------------------- | ------------------------------------------------------ |
| 进程还在，并且 `GET {endpoint}/json/version` 成功 | 附着，不再开第二个                                     |
| 进程没了，目录还在                                | 用同一份目录启动，另分配端口，写回新的 pid 和 endpoint |
| 目录是空的                                        | 启动后走登录。结果不是 `ready` 之前，发布不能选它      |

`login_status` 三个值：

| 值               | 含义                                       |
| ---------------- | ------------------------------------------ |
| `unknown`        | 建档之后还没探过                           |
| `ready`          | 当前浏览器已经在这个号的后台。发布可以选它 |
| `login_required` | 还在登录页，或登录被拦住。发布不选它       |

登录尽量自动做，按页面上实际出现的东西：

| 页面                   | 动作                               | 材料                                                       |
| ---------------------- | ---------------------------------- | ---------------------------------------------------------- |
| 账号、密码框           | 本服务填进这个浏览器               | `login_name`、`password`                                   |
| 短信或邮箱验证码框     | 本服务填进这个浏览器，然后继续探活 | 调用方经 `account.submit-code` 交来。本服务不生成、不保存  |
| 二维码                 | 截下来放进账号导出                 | 人用手机扫这一张。扫完再探活。登录态留下之后，下次不必再扫 |
| 图片验证码、滑块、点选 | 不做                               | `login_block = captcha`，号停在 `login_required`           |

`account.login` 打开或附着这个号的浏览器，能填的先填。停住时把 `login_block` 写成 `password`、`sms`、`qr`、`captcha` 之一。调用方补上缺的材料后再调。探活确认已在后台，`login_status` 改为 `ready`，`login_block` 清空。

密码和验证码不写入 `tasks/`、`results/`，也不出现在任何导出里。二维码图片只在 `login_block = qr` 时随账号导出给出（字段 `qr_image`，Base64 PNG）。

探活规则写在 `hooks/channel-login/channels/*.ts` 的 `login`。检查任务是 `tasks/login-<account_id>.md`，原始结果是 `results/login-<account_id>.json`，入库后以 `login_status` 和 `login_checked_at` 为准。

掉登录只影响这个号。把它标成 `login_required`，从可发集合里拿掉。已经排着的稿留在发布队列里，不因为这个号掉线而失败。

## 发布

入队的一篇稿包含：渠道、品牌、标题、正文 HTML（`content_html`）、正文纯文本（`content_text`）、是否允许真正提交（`submit`）。各渠道的可选材料如下表，缺了必填材料时在入队时返回参数错误，不进数据库。

| 渠道           | 必填材料                                         | 可选材料                                         |
| -------------- | ------------------------------------------------ | ------------------------------------------------ |
| 搜狐           | title、content_html                              | —                                                |
| 今日头条       | title、content_html、content_text                | subtitle（title >30 字时必填）                   |
| 抖音           | title、content_html、tags（恰好 5 个）           | summary（≤30 字，不填则由 Harness 截取前 30 字） |
| 自有站、科普站 | title、content_html                              | —                                                |
| 微信公众号     | title、content_html、cover（封面文件路径或 URL） | —                                                |
| 百家号         | title                                            | —                                                |

`publish_task.account_id` 在选号之前为空，`status = pending`。队列按 `queued_at` 先来先发，并且跨天。当天没有可发的号，稿继续是 `pending`，不改成失败，CMC-AI 不用重新提交。

出队时才选号。四个条件同时成立：

- 渠道、品牌和这篇稿一致
- `login_status = ready`
- 这个号没有另一篇 `running`
- 这个号的 `quota_remaining` 大于 0（或尚未观测为 null，乐观放行），且今天没有被 `quota_blocked_at` 拦截

选中后写上 `account_id`，状态改为 `running`，按账号那一节找回浏览器，再探一次登录。探完不是 `ready`：清掉这次的 `account_id`，稿回到 `pending`，这个号改为 `login_required`。接着由账号那条路登录，发布不去填密码。

配额通过四个字段管理：`daily_quota`（账号覆盖值，null=用渠道默认，0=暂停账号）、`quota_remaining`（预估剩余配额，从 Harness 观测值矫正）、`quota_day`（配额所属日期，北京时间 YYYY-MM-DD）、`quota_blocked_at`（编辑器报额度用完的时刻，当天不再进入候选）。

发布前乐观扣减：若 `quota_remaining` 不为 null，提前减 1（最低到 0）。发布后以 Harness 观测到的编辑器剩余篇数矫正：若结果带回 `remaining_quota`，直接覆盖 `quota_remaining`。编辑器报额度用完（`error_message` 含「额度」字样）时，记录 `quota_blocked_at` 时刻戳，任务放回 `pending`；该账号当天不再进入候选，第二天北京时间 00:00 后重置。

同一号同时只有一篇 `running`。不同的号可以同时发，并发数是 `PUBLISHER_QUEUE_CONCURRENCY`，默认 5。发布失败或异常时保留浏览器现场，用 `browser_hold` 暂停该账号分配；人工调用 `account.close` 后解除。其他账号继续执行，服务重启也不关闭保留的现场。

执行结束后任务只更新这几项：`account_id`、`account_name`、`url`、`status`、`error_message`。

| status    | 含义                                                                      | CMC-AI                 |
| --------- | ------------------------------------------------------------------------- | ---------------------- |
| `pending` | 还在排队，或被放回。今天没有号，或选中的号临时不能发                      | 不入总表，不必重交     |
| `running` | 已经选中一个号，浏览器正在做                                              | 不入总表               |
| `success` | 后台按精确标题核对过，`url` 是这篇文章的地址（微信草稿和民福康 url 为空） | 按 `account_id` 入总表 |
| `failed`  | 执行停了，并写了原因                                                      | 先不入总表             |

`failed` 的常见原因写在 `error_message`：没有这个渠道的规则、额度用完、材料不全、百家号暂停、同标题已存在。登录不够不用 `failed` 表达，号上的 `login_status` 已经表达了，稿回到 `pending`。

## 渠道规则

这些规则写在 `hooks/customer-content/channels/*.ts` 的 `publish` 字段，随 `tasks/<task_id>.md` 交给 Harness。Harness 只附着这次选中的那个 `endpoint`。一篇只提交一次。`submit` 不是 `true` 时只保存草稿。

| 渠道       | 每天每号 | 发布时执行规则                                                                                                                                                                                                                                                                              |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 自有站     | 不限     | 先按标题查重，同标题已存在就停（`error_message: 同标题已存在`）；关联疾病由 Harness 阅读稿件后从疾病库选择；一篇只提交一次，1 篇 = 1 次浏览器提交，7 个域名由 CMC-AI 展开                                                                                                                   |
| 科普站     | 不限     | 规则同自有站；独立账号体系，端口 9301/9302；按标题判重，同标题不同正文也停                                                                                                                                                                                                                  |
| 搜狐       | 5        | 正文用 `text/html` 写入（不能用 `text/plain`，否则 h2 被洗掉）；编辑器显示剩余 0 篇就停（`error_message: 今日额度已用完`），不点发布；停在 `addarticle?contentStatus=1` 草稿页即为额度用完；用精确标题在后台核对，确认后才写 url；1 篇 = 2 行（www + 手机搜狐）由 CMC-AI 展开，本服务发一次 |
| 今日头条   | 20       | title ≤30 字直接用；>30 字时用 subtitle 作为线上标题，subtitle 本身不超过 30 字，task 里没有 subtitle 就停（`error_message: 线上标题超过 30 字`）；HTML 正文原样写入，纯文本正文先 html.unescape() 再写入；编辑器显示 0 篇就停                                                              |
| 抖音       | 10       | 图文 title ≤20 字，超出就停（`error_message: 图文标题超过 20 字`）；话题正好 5 个；发布前校验正文不含竞品药品商品名，含则停（`error_message: 正文含竞品药名`）；url 路径必须是 `/note/<19位数字>`，核对不上就 failed                                                                        |
| 微信公众号 | 不限     | 只保存草稿，即使 submit=true 也不点发表；封面必须随稿提供，首条尺寸 1000×425，其余 1000×1000，缺封面就停（`error_message: 缺封面图`）；仅法赞 / 雷考 / 达克宁品牌可用该品牌预设封面，其他品牌不套预设；url 留空，`status = success`                                                         |
| 百家号     | —        | 暂停。不打开编辑器，直接 `status = failed`，`error_message: 百家号暂停发布`；url 形态备注：`http://baijiahao.baidu.com/s?id=<19位>`，恢复发布时用此格式                                                                                                                                     |

民福康不在本服务的渠道表里。民福康稿的整理、两版 xlsx、人工发布和链接回传全部在 CMC-AI 侧完成，不经过 `task.enqueue`，也不出现在 `export.tasks` 里。

## 导出

没有 webhook。CMC-AI 用登录 cookie，或 `Authorization: Basic base64(app-id:app-secret)`，调导出接口，把结果存成自己的表或文件。

**`export.accounts`** 每个号一行：

| 字段               | 说明                                                  |
| ------------------ | ----------------------------------------------------- |
| `account_id`       | UUID                                                  |
| `name`             | 账号显示名                                            |
| `channel`          | 渠道名                                                |
| `brand`            | 品牌名                                                |
| `browser_status`   | `open` / `closed`                                     |
| `login_status`     | `unknown` / `ready` / `login_required`                |
| `login_block`      | `password` / `sms` / `qr` / `captcha` / `null`        |
| `login_checked_at` | ISO 8601 或 null                                      |
| `qr_image`         | Base64 PNG，仅 `login_block = qr` 时有值，其余为 null |

不含密码、验证码、Cookie、调试端口和进程号。

**`export.tasks`** 每篇稿一行：

| 字段            | 说明                                         |
| --------------- | -------------------------------------------- |
| `task_id`       | UUID                                         |
| `channel`       | 渠道名（含「民福康」）                       |
| `brand`         | 品牌名                                       |
| `title`         | 稿件标题                                     |
| `account_id`    | 选号后填入，民福康和未选号时为 null          |
| `account_name`  | 选号后填入，民福康和未选号时为 null          |
| `status`        | `pending` / `running` / `success` / `failed` |
| `url`           | 文章地址，微信草稿和民福康为空字符串         |
| `error_message` | 失败原因，成功时为 null                      |
| `queued_at`     | 入队时间 ISO 8601                            |

CMC-AI 用账号导出来显示哪些号可以发、哪些号还差扫码或验证码。用任务导出来入总表，以及生成民福康整理表。导出接口不分页，全量返回。

## 数据放在哪

PostgreSQL，库 `cmc_publisher`。表名带 `prefixMap.db` 前缀。非生产前缀是 `cmc_publisher_dev_`。连接信息在 `packages/configs/.conf/conf.json`，不放环境变量。

**publish_account**，唯一键 `(channel, brand, name)`。

列：`account_id`、`name`、`channel`、`brand`、`login_name`、`password`、`login_url`、`headless`、`browser_status`、`login_status`、`login_block`、`login_checked_at`、`quota_blocked_at`、`daily_quota`、`quota_remaining`、`quota_day`、`endpoint`、`debug_port`、`browser_pid`、`create_timestamp`、`last_update_timestamp`。

**publish_task**。

列：`task_id`、`account_id`（选号前 null）、`account_name`、`title`、`subtitle`、`channel`、`brand`、`content_html`、`content_text`、`tags`（text[]）、`summary`、`cover`、`submit`、`status`、`url`、`error_message`、`queued_at`、`create_timestamp`、`last_update_timestamp`。

`status` 只有 `pending`、`running`、`success`、`failed`。

文件是执行时的交接，入库之后以表为准。

| 路径                         | 内容                               |
| ---------------------------- | ---------------------------------- |
| `apps/server/tasks/`         | 交给浏览器的说明。不含密码和验证码 |
| `apps/server/results/`       | 浏览器写回的原始 JSON              |
| `apps/server/data/browsers/` | 各账号的 Chrome 目录               |
| `apps/server/data/patches/`  | 这一次附着用的补丁                 |
| `apps/server/static/temp/`   | 二维码和别的临时图片               |
| `apps/server/.dsh/`          | Harness 的 profile                 |

## 组件和接口

| 组件     | 位置                               | 职责                                                  |
| -------- | ---------------------------------- | ----------------------------------------------------- |
| HTTP     | `router/register`、`router/routes` | 鉴权。一次请求只有一个 action                         |
| 账号     | `hooks/channel-login`              | 代填、探活、维护 `login_status`                       |
| 发布     | `hooks/customer-content`           | 开关浏览器、队列、出队选号、渠道提示词                |
| 执行     | `hooks/customer-content/harness`   | 附着选中的浏览器，把任务交给 Harness                  |
| 队列循环 | `hooks/customer-content/worker.ts` | 进程内出队。`PUBLISHER_RUNNER=0` 时不跑，接口仍可读写 |
| 存储     | `store/tasks.ts`、`apps/tables`    | PostgreSQL                                            |
| 配置     | `packages/configs`                 | `getSysConf()`                                        |

服务监听 `127.0.0.1:3090`。调试端口不对公网开放。

`POST /api/publish-action`。成功体是 `{ data: { <action>: ... } }`，失败体是 `{ error: { code, msg } }`，HTTP 仍是 200。除 `POST /api/auth/login` 和 `POST /api/auth/logout` 外，要带登录 cookie，或 `Authorization: Basic base64(app-id:app-secret)`。

| 动作                  | 路   | 作用                                                        |
| --------------------- | ---- | ----------------------------------------------------------- |
| `account.create`      | 账号 | 建档。同一渠道+品牌+名称已存在则报错                        |
| `account.update`      | 账号 | 改登录名、密码、headless。不能改渠道和品牌                  |
| `account.remove`      | 账号 | 删除。有 `pending`/`running` 任务时拒绝。先关浏览器         |
| `account.list`        | 账号 | 分页列表，支持按 channel/brand/name/login_status 过滤       |
| `account.detail`      | 账号 | 单号详情                                                    |
| `account.open`        | 账号 | 打开这个号的浏览器（进程已在则复用）                        |
| `account.close`       | 账号 | 关掉浏览器。有 running 任务时拒绝                           |
| `account.login`       | 账号 | 代填密码。停住时写 `login_block`；已 ready 则跳过           |
| `account.submit-code` | 账号 | 把调用方交来的短信码或邮箱码填进去，完成后探活              |
| `account.check`       | 账号 | 只探活，不填、不发                                          |
| `task.enqueue`        | 发布 | 接收渠道、品牌、稿，不接收 account_id；校验必填材料         |
| `task.queue`          | 发布 | 查看当前 pending/running 队列                               |
| `task.list`           | 发布 | 分页列表，支持按 status/channel/brand/title/account_id 过滤 |
| `task.detail`         | 发布 | 单篇详情（含 content_html）                                 |
| `task.remove`         | 发布 | 删除 pending/failed 的任务；running 时拒绝                  |
| `export.accounts`     | 导出 | 全量账号导出，含 qr_image                                   |
| `export.tasks`        | 导出 | 全量任务导出（含民福康行）                                  |

## 标准样例

所有请求 `Content-Type: application/json`，`POST /api/publish-action`。成功响应体统一为 `{"data":{"<action>":...}}`，失败为 `{"error":{"code":"...","msg":"..."}}` 且 HTTP 仍是 200。

### account.create

```json
// 请求
{"account.create":{"name":"脉脉爱健康","channel":"搜狐","brand":"雷诺考特","login_name":"momo@example.com","password":"secret","headless":true}}

// 响应
{"data":{"account.create":{"account_id":"a1b2c3d4-..."}}}
```

### account.login

```json
// 请求
{"account.login":{"account_id":"a1b2c3d4-..."}}

// 响应（已 ready，无需操作）
{"data":{"account.login":{"login_status":"ready","login_block":null}}}

// 响应（需要短信码）
{"data":{"account.login":{"login_status":"login_required","login_block":"sms"}}}

// 响应（需要扫二维码，含图片）
{"data":{"account.login":{"login_status":"login_required","login_block":"qr","qr_image":"iVBORw0KGgo..."}}}
```

### account.submit-code

```json
// 请求（调用方把收到的短信码/邮箱码发过来）
{"account.submit-code":{"account_id":"a1b2c3d4-...","code":"123456"}}

// 响应（填完码后探活通过）
{"data":{"account.submit-code":{"login_status":"ready","login_block":null}}}

// 响应（填完码后仍未登录）
{"data":{"account.submit-code":{"login_status":"login_required","login_block":"sms"}}}
```

### account.check

```json
// 请求
{"account.check":{"account_id":"a1b2c3d4-..."}}

// 响应
{"data":{"account.check":{"login_status":"ready","error_message":null}}}
```

### task.enqueue

```json
// 请求（搜狐，可提交）
{"task.enqueue":{
  "channel":"搜狐","brand":"雷诺考特",
  "title":"雷诺考特鼻喷雾剂的正确使用方法",
  "content_html":"<h2>什么是雷诺考特</h2><p>...</p>",
  "content_text":"什么是雷诺考特\n...",
  "submit":true
}}

// 请求（今日头条，标题超 30 字，带副标题）
{"task.enqueue":{
  "channel":"今日头条","brand":"雷诺考特",
  "title":"雷诺考特鼻喷雾剂使用方法与注意事项全面解析",
  "subtitle":"雷诺考特鼻喷雾剂的正确使用方法",
  "content_html":"<p>...</p>",
  "content_text":"...",
  "submit":true
}}

// 请求（抖音，话题正好 5 个）
{"task.enqueue":{
  "channel":"抖音","brand":"雷诺考特",
  "title":"雷诺考特怎么用",
  "summary":"雷诺考特鼻喷雾剂的正确打法",
  "content_html":"<p>...</p>",
  "content_text":"...",
  "tags":["雷诺考特","鼻炎","鼻喷雾剂","过敏性鼻炎","用药指南"],
  "submit":true
}}

// 请求（微信公众号，含封面，只存草稿）
{"task.enqueue":{
  "channel":"微信公众号","brand":"雷诺考特",
  "title":"雷诺考特使用指南",
  "content_html":"<p>...</p>",
  "content_text":"...",
  "cover":"/data/covers/lekaoite-2026-12.jpg",
  "submit":false
}}

// 响应
{"data":{"task.enqueue":{"task_id":"t1b2c3d4-...","status":"pending"}}}

// 失败响应（抖音 tags 不是 5 个）
{"error":{"code":"PARAM_ERROR","msg":"抖音话题必须正好 5 个"}}

// 失败响应（头条 title >30 字且无 subtitle）
{"error":{"code":"PARAM_ERROR","msg":"今日头条标题超过 30 字时必须提供 subtitle"}}

// 失败响应（微信缺封面）
{"error":{"code":"PARAM_ERROR","msg":"微信公众号投稿必须提供 cover"}}
```

### task.queue

```json
// 请求
{"task.queue":{}}

// 响应（pending + running 的稿，不含 content_html）
{"data":{"task.queue":[
  {"task_id":"t1...","channel":"搜狐","brand":"雷诺考特","title":"...","status":"pending","account_id":null,"queued_at":"2026-12-04T09:10:00.000Z"},
  {"task_id":"t2...","channel":"今日头条","brand":"达克宁","title":"...","status":"running","account_id":"a1...","account_name":"率真精灵","queued_at":"2026-12-04T09:05:00.000Z"}
]}}
```

### task.list

```json
// 请求（按渠道 + 状态过滤，分页）
{"task.list":{"form":{"channel":"搜狐","status":"success"},"limit":{"current":1,"size":20}}}

// 响应
{"data":{"task.list":{"list":[
  {"task_id":"t3...","channel":"搜狐","brand":"雷诺考特","title":"...","status":"success",
   "account_id":"a2...","account_name":"脉脉爱健康","url":"https://www.sohu.com/a/123456_...","queued_at":"...","error_message":null}
],"count":47}}}
```

### task.detail

```json
// 请求
{"task.detail":{"task_id":"t3..."}}

// 响应（含 content_html）
{"data":{"task.detail":{"info":{
  "task_id":"t3...","channel":"搜狐","brand":"雷诺考特","title":"...","status":"success",
  "account_id":"a2...","account_name":"脉脉爱健康","url":"https://www.sohu.com/a/123456_...",
  "content_html":"<h2>...</h2><p>...</p>","submit":true,"error_message":null,"queued_at":"..."
}}}}
```

### task.remove

```json
// 请求
{"task.remove":{"task_id":"t4..."}}
// 响应
{"data":{"task.remove":"ok"}}
// 失败（running 中）
{"error":{"code":"CONFLICT","msg":"任务正在执行"}}
```

### export.accounts

```json
// 请求
{"export.accounts":{}}

// 响应
{"data":{"export.accounts":[
  {"account_id":"a1...","name":"脉脉爱健康","channel":"搜狐","brand":"雷诺考特",
   "browser_status":"open","login_status":"ready","login_block":null,
   "login_checked_at":"2026-12-04T08:00:00.000Z","qr_image":null},
  {"account_id":"a2...","name":"率真精灵","channel":"今日头条","brand":"雷诺考特",
   "browser_status":"closed","login_status":"login_required","login_block":"qr",
   "login_checked_at":"2026-12-04T07:55:00.000Z","qr_image":"iVBORw0KGgo..."}
]}}
```

### export.tasks

```json
// 请求
{"export.tasks":{}}

// 响应
{"data":{"export.tasks":[
  {"task_id":"t3...","channel":"搜狐","brand":"雷诺考特","title":"雷诺考特使用方法",
   "account_id":"a1...","account_name":"脉脉爱健康","status":"success",
   "url":"https://www.sohu.com/a/123456_789","error_message":null,"queued_at":"2026-12-04T09:00:00.000Z"},
  {"task_id":"t5...","channel":"抖音","brand":"达克宁","title":"达克宁怎么用",
   "account_id":"a4...","account_name":"路边见闻","status":"success",
   "url":"https://www.douyin.com/note/7312345678901234567","error_message":null,"queued_at":"2026-12-04T09:03:00.000Z"},
  {"task_id":"t6...","channel":"微信公众号","brand":"雷诺考特","title":"雷诺考特指南",
   "account_id":"a3...","account_name":"公众号账号","status":"success",
   "url":"","error_message":null,"queued_at":"2026-12-04T09:02:00.000Z"}
]}}
```

## CMC-AI 需要补充的功能

CMC-AI 负责前台交互、稿件池、判重、总表和民福康整理。与本服务交互的主要有三个新页面/功能：

### 1. 有效性分析新增「文章发布记录」tab

**位置**：`views/data-analysis-next/index.vue` 或独立新页面

**作用**：展示所有入队的稿件执行状态，支持手动操作发布队列

**功能点**：

1. **发布记录列表**
   - 调用 `task.list` 获取全量或按条件过滤的任务
   - 表格列：task_id（隐藏或简写）、标题、渠道、品牌、状态（pending/running/success/failed）、账号名、URL、入队时间、错误原因
   - 支持按渠道、品牌、状态过滤
   - 支持按标题搜索
   - 分页展示

2. **状态标识**
   - `pending`：灰色 / 排队中
   - `running`：蓝色 / 执行中
   - `success`：绿色 / 已发布（点击 URL 可跳转到文章地址）
   - `failed`：红色 / 失败（鼠标悬停显示 error_message）

3. **操作按钮**
   - 查看详情：调用 `task.detail`，弹窗展示完整 content_html
   - 删除任务：仅 pending/failed 时可删，调用 `task.remove`

4. **队列概览卡片**
   - 调用 `task.queue` 获取当前 pending + running 队列
   - 显示：排队中 X 篇、执行中 Y 篇
   - 点击展开实时队列详情

5. **刷新按钮**
   - 手动刷新列表（running 任务可能随时变 success/failed）
   - 可选：10 秒自动轮询

### 2. 内容管理支持发布到渠道

**位置**：`views/content-management/index.vue`（已有的内容管理页面）

**作用**：在内容管理页新增「发布到平台」入口，渠道列表写死在前端，不依赖 distribute 表，直接调 cmc-publisher `task.enqueue` 入队

**原则**：不改 distribute 表和现有分发组件；发布渠道完全独立，改动范围最小

---

#### 渠道列表（写死在前端）

```js
// 固定发布渠道，不从后端读取
export const PUBLISH_CHANNELS = [
  { channel: '搜狐', enabled: true },
  { channel: '今日头条', enabled: true },
  { channel: '抖音', enabled: true },
  { channel: '自有站', enabled: true },
  { channel: '科普站', enabled: true },
  { channel: '微信公众号', enabled: true },
  { channel: '百家号', enabled: false }, // 暂停发布
];
```

百家号 `enabled: false`，在 UI 置灰、不可勾选，显示"暂停发布"标记。

---

#### 前端新增「发布到平台」弹窗

在内容管理行操作区新增「发布」按钮，点击后弹出发布对话框：

- 渠道多选（从 `PUBLISH_CHANNELS` 渲染，百家号置灰）
- 品牌下拉（必选，从现有品牌列表取）
- 确认后逐渠道调 cmc-publisher `POST /api/publish-action`：

```json
{
  "task.enqueue": {
    "channel": "今日头条",
    "brand": "达克宁",
    "title": "文章标题",
    "content_html": "<p>...</p>",
    "submit": true
  }
}
```

`subtitle`、`tags`、`summary`、`cover`、`content_text` 均不传，由发布机 AI 自动生成。

---

#### 发布记录存储

入队成功后，把返回的 `task_id` 记录在前端状态（或写入现有 `file_upload_distribute` 表）。

若写库，`file_upload_distribute` 只需新增一列：

```sql
ALTER TABLE file_upload_distribute ADD COLUMN task_id uuid;
```

---

#### 状态同步（轮询）

在「有效性分析 → 文章发布记录」tab 或内容管理页，定时调 `export.tasks`，用 `task_id` 匹配，更新状态和文章 URL。distribute 表本身不回写。

### 3. 新增「发布账号管理」页面

**路由**：`/publish-accounts` 或 `/settings/publish-accounts`

**作用**：管理各渠道发布账号的登录态和凭证

**功能点**：

1. **账号列表**
   - 调用 `account.list` 获取全量账号
   - 表格列：账号名、渠道、品牌、浏览器状态（open/closed）、登录状态（ready/login_required/unknown）、登录阻塞（password/sms/qr/captcha）、最后检查时间
   - 支持按渠道、品牌、登录状态过滤

2. **状态标识**
   - `ready`：绿色勾 ✓ / 可发布
   - `login_required`：红色叉 ✗ / 需要登录，显示 login_block 原因
   - `unknown`：灰色问号 ? / 未探活

3. **新建账号**
   - 弹窗表单：账号名（唯一）、渠道（下拉）、品牌（下拉）、登录名（可选，代填用）、密码（可选，代填用）、登录页地址（自有站/科普站必填）、是否 headless（默认 true）
   - 提交后调用 `account.create`

4. **账号操作**
   - **打开浏览器**：调用 `account.open`，显示 endpoint（调试用）
   - **关闭浏览器**：调用 `account.close`
   - **探活**：调用 `account.check`，刷新登录状态
   - **登录**：调用 `account.login`
     - 若返回 `login_block = sms`：弹窗输入验证码，调用 `account.submit-code`
     - 若返回 `login_block = qr`：弹窗显示二维码图片（Base64 PNG），提示"请用手机扫码"，提供"已扫码，继续探活"按钮再次调用 `account.check`
     - 若返回 `login_block = password`：提示"账号或密码不正确，请编辑账号凭证"
     - 若返回 `login_block = captcha`：提示"需要处理图形验证码，请联系管理员"
   - **编辑**：弹窗编辑账号名、登录名、密码、登录页地址、headless，调用 `account.update`
   - **删除**：确认后调用 `account.remove`（有排队任务时拒绝）

5. **批量探活**
   - 全选或多选账号，批量调用 `account.check`，刷新所有登录状态

6. **导出账号状态**
   - 调用 `export.accounts`，下载 JSON 或展示在表格（含 qr_image）

### 4. 总表自动入账（后台定时任务）

**位置**：CMC-AI 后端定时任务或前端轮询

**作用**：定期拉取 `export.tasks`，将 `status = success` 的任务按实际使用的 `account_id` 和 `account_name` 写入总表

**逻辑**：

1. 调用 `export.tasks` 获取全量任务导出
2. 过滤 `status = 'success'` 且未入账的任务（通过 task_id 去重）
3. 对于搜狐：一条 task 展开为 2 行（www + 手机搜狐）
4. 对于自有站：一条 task 展开为 7 个域名
5. 其他渠道：1 条 task = 1 行
6. 写入总表时记录：标题、渠道、品牌、账号名、URL、发布时间
7. 标记该 task_id 已入账，避免重复

### 5. 民福康整理表生成（独立功能）

**位置**：CMC-AI 内部，不经过发布机

**作用**：民福康稿件不走 `task.enqueue`，完全在 CMC-AI 侧处理

**流程**：

1. CMC-AI 接收民福康稿件、判重
2. 生成民福康两版 xlsx（格式按现有规则）
3. 人工发布后，把链接回传到 CMC-AI 总表
4. 民福康不出现在 `export.tasks` 里

---

## 和现在代码的差距（cmc-publisher 发布机侧）

现在的实现已按上面完成，剩余工作：

- ✅ **入队不绑账号**：已完成。`task.enqueue` 不要求 `account_id`，选号逻辑在 `claimNext`
- ✅ **任务状态精简**：已完成。只有 `pending`/`running`/`success`/`failed`
- ✅ **出队选号逻辑**：已完成。`claimNext` 原子选号，按渠道/品牌/login_status/quota/running
- ✅ **publish_task 表新增列**：已完成。`subtitle`、`content_text`、`tags`、`summary`、`cover` 已加
- ✅ **account.login / account.submit-code**：已完成。`channel-login/login.ts` 实现代填和探活
- ✅ **login_block 和 qr_image**：已完成。表已加列，`export.accounts` 返回 Base64 PNG
- ✅ **action 命名统一**：已完成。路由已改为 `task.*` 和 `account.*` 命名
- ✅ **每日额度计数**：已完成。每个号持有 `quota_remaining`、`quota_day`（YYYY-MM-DD 北京时间）和 `quota_blocked_at`（编辑器报额度用完后当天拦截）。发布前乐观扣减 1，发布后用 Harness 读到的编辑器剩余篇数矫正。渠道每日默认值：搜狐 5、今日头条 20、抖音 10；每个号可通过 `daily_quota` 覆盖（null=用渠道默认，0=暂停账号）
- ✅ **民福康不入队**：已完成。`validateEnqueue` 白名单校验，民福康不在列表中
