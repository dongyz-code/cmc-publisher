# 客户内容发布

DeepSeek Harness 执行当前目录里的任务。所有浏览器页面观察和交互都必须通过 Harness AI 和已挂载的 browser-use 插件完成。

- 接口任务写在 `tasks/<task_id>.md`。文件里有稿件、渠道、账号和是否允许发布。
- 发布结果写到 `results/<task_id>.json`：`url`、`status`、`error_message`。不要把 Cookie、验证码或账号密码写进结果。
- 截图和其他临时文件写到 `static/temp/`。不要写在当前目录。
- 登录状态检查、账号登录和发布中的所有页面读取、导航、点击、输入、扫码状态识别都由 Harness AI 完成。publisher 只管理会话和队列、传递本步骤所需输入、校验 Harness 的结构化结果。
- 禁止用 CDP、注入 JavaScript/DOM、Playwright、Puppeteer 或其他自写浏览器控制脚本直接读取或操作平台页面；需要新增页面能力时，扩展 Harness 任务提示词和结果协议。
- 发布任务看到登录页、二维码或短信验证时停止发布，并返回 error_message「需要重新登录」。认证输入不得写入应用日志、任务文件或结果文件。
- 浏览器已经附着在任务指定的账号上。不要切换账号，也不要登录其他账号。
- 任务写明「只保存草稿」时不要点击发布。写明「可以发布」才提交。
