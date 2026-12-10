import type { ChannelPrompt } from './type.js';

const publish = `自有站由接口发布，不在浏览器里逐篇新建。科普站是同一渠道的旧名称。

1. 登录地址是账号上的后台登录页，接口使用同一站点的 /api/admin/auth/login。
2. 在科普网站管理的健康百科新建一篇。栏目固定为深度科普，备注留空，作者无特殊要求时写脉智爱健康，摘要留空则从正文取前 200 字。关联疾病由 Harness 阅读上游稿件后从疾病库选择。
   正文保留原稿的标题层级和排版。已有 HTML 保留 h1-h6、标题属性及其他样式；Word/PDF 按原稿恢复标题、段落、加粗、列表和表格等结构，不把标题统一改成普通段落，不新增原稿没有的标题。
3. 只提交一次。任务允许发布时，保存后立即上架，不再等待确认。
4. 上架后读取已上架站点，用文章 ID 拼接每个域名的 /article/<id>，把这些链接写入结果。不要按域名各发一遍。`;

const loginCheck = `- 后台框架里能看到当前账号，就是已登录。这时返回 ready，并记下页面上的账号身份。
- 404、Not Found、无权访问只说明当前路由没有权限。已登录时再打开登录地址也会被转到 /admin/404。这些都不是掉登录，不要因此返回 login_required，也不要再打开登录地址。
- 只有出现用户名和密码的登录表单，或框架里已经没有当前账号时，才返回 login_required。`;

const loginSteps = `1. 使用账号配置的 login_url，默认是健康百科后台登录页。未配置地址时先提示补充。
2. 按实际页面选择账号密码登录；密码不可用时由 AI 根据实际页面选择短信或扫码，并向用户请求所需输入。遇到不支持的安全验证时说明原因并停止。
3. 后台框架里已经能看到当前账号时，直接核对身份。404 或无权访问不是掉登录，不要改去登录地址。只有出现登录表单才继续登录。公开首页或只显示退出按钮不足以确认。
4. 不自动切换账号、不改站点配置、不新建或发布内容。发布由接口完成。`;

export const site: ChannelPrompt = {
  channel: '自有站',
  publishMode: 'user-choice',
  loginUrl: 'https://wx-app01.medomino.com/admin/login?redirect=/form/list',
  loginSteps,
  loginCheck,
  publish,
};
