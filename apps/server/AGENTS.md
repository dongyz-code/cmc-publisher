# 客户内容发布

DeepSeek Harness 执行当前目录里的任务。所有浏览器页面观察和交互都必须通过 Harness AI 和已挂载的 browser-use 插件完成。

- 一次执行的工作目录是 `static/temp/<日期>/run/<任务ID>/`。只读写这个目录。`task.md` 是任务说明，原稿副本是 `source.*`，发布结果是 `result.json`，字段为 `url`、`status`、`error_message`、`remaining_quota`。截图、页面快照和控制台日志只写其中的 `browser/`。不要把 Cookie、验证码或账号密码写进结果。
- Harness 操作日志写到 `static/logs/harness/<日期>/<任务ID>.log`。登录临时目录写到 `static/temp/<日期>/`。不要在服务根目录写截图或日志。午夜清理会删除 3 天前的临时日期目录，以及 14 天前的 Harness 日志。
- 稿件原文件留在 `data/uploads/`，Harness 配置留在 `.dsh/`。这两处不随临时目录清理。
- 登录状态检查、账号登录和发布中的所有页面读取、导航、点击、输入、扫码状态识别都由 Harness AI 完成。publisher 只管理会话和队列、传递本步骤所需输入、校验 Harness 的结构化结果。
- 禁止用 CDP、注入 JavaScript/DOM、Playwright、Puppeteer 或其他自写浏览器控制脚本直接读取或操作平台页面；需要新增页面能力时，扩展 Harness 任务提示词和结果协议。
- 发布任务看到登录页、二维码或短信验证时停止发布，并返回 error_message「需要重新登录」。认证输入不得写入应用日志、任务文件或结果文件。
- 浏览器已经附着在任务指定的账号上。不要切换账号，也不要登录其他账号。
- 任务写明「只保存草稿」时不要点击发布。写明「可以发布」才提交。
