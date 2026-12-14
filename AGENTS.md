# cmc-publisher

CMC-AI 的客户内容发布服务。稿件发到渠道账号；页面、总表和民福康留在 CMC-AI。

## 布局

- 客户内容的账号、任务、队列和渠道提示词在 `apps/server/src/hooks/customer-content/`。浏览器附着和任务文件也在这个目录的 `harness/`。
- 渠道账号登录在 `apps/server/src/hooks/channel-login/`。探活、`login_required` 和停队列在这里。
- 渠道规则写在 `hooks/customer-content/channels/`，随任务文件交给浏览器执行。
- 路由按 agent01：`router/routes-one` 汇总，`router/register` 挂载。`/api/auth/login` 和 `/api/auth/logout` 以外的 `/api` 要带登录 cookie，或第三方的 `Authorization: Basic base64(app-id:app-secret)`。应用写在 `authorization.apps`。
- 系统配置读 `packages/configs` 的 `getSysConf()`。库只用 PostgreSQL。
- `apps/server/AGENTS.md` 是浏览器执行时的站立规则。一次执行的工作目录是 `apps/server/static/temp/<日期>/run/<任务ID>/`。任务说明 `task.md`、原稿副本 `source.*`、结果 `result.json` 和截图 `browser/` 都在这个目录里，Harness 只读写这里。

## 登录

CMC-AI 发起账号登录会话；所有平台页面观察和认证交互由 Harness AI 在账号专属浏览器中完成。publisher 只编排登录会话、传递当前步骤所需的用户输入、校验结构化结果并维护登录状态。二维码和手机确认状态返回 CMC-AI。图片验证码或滑块出现时保持账号浏览器打开，等人在当前窗口完成后继续核对。未知页面或身份不匹配时结束会话并说明原因。认证输入不得写入应用日志、任务文件或结果文件。

## 代码风格与命名约定

以下规则统一适用于服务端、React、Vue 和共享包中的 JS/TS 代码，包括 JSX 与 Vue 模板中的表达式。组件、Hook 和组合式函数按各框架惯例组织。

使用 TypeScript ESM、两个空格缩进、单引号和分号。应用内部优先使用 `@` 别名，工作区包使用 `@repo/*`。React/Vue 组件和导出类型使用 `PascalCase`，函数和变量使用 `camelCase`，已有约定的路由名使用点分隔小写形式，例如 `sys.user`。ESLint flat config 来自 `@repo/eslint-config`；许多 `lint` 脚本也会运行 `tsc`、`vue-tsc` 或构建。

### 条件与控制流程

- `if`、`else`、`for`、`for...of`、`for...in`、`while` 和 `do...while` 的语句体一律使用大括号，即使只有一行 `return` 或 `throw`。允许使用 `else if` 串联分支。
- 禁止使用三元表达式 `condition ? a : b`，简单二选一也使用明确分支。优先通过提前返回减少嵌套；复杂条件使用含义明确的具名变量或函数。
- 保留 `??` 处理 `null` / `undefined` 默认值、`?.` 处理可选访问；合法的 `0`、`false` 和空字符串不能因宽泛的兜底被替换。

```ts
if (!user) {
  throw new Error('用户不存在');
}
```

### 类、函数与封装

- 需要维护状态、资源或生命周期的模块使用类，例如缓存空间、任务执行器；纯计算、校验和数据转换使用普通函数。React/Vue 的状态组织沿用框架惯例。
- 类使用私有字段保护内部状态，通过职责明确的业务方法操作状态；优先组合。引入继承时，应有实际存在的共同契约与实现复用需求。
- 抽取函数、类或模块时，必须承担明确职责：维护状态、集中业务规则、隐藏底层细节或消除实际重复。独立且复杂的流程即使只有一个调用方，也可以封装。
- 只有转发调用、改名或补类型的包装不单独成层；直接使用现有能力。不要为尚未出现的多种实现预先引入工厂、基类或策略体系。