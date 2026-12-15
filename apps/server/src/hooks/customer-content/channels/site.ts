import type { ChannelPrompt } from './type.js';

const publish = `自有站由接口发布，不在浏览器里逐篇新建。科普站是同一渠道的旧名称。

1. 登录地址是账号上的后台登录页，接口使用同一站点的 /api/admin/auth/login。
2. 在科普网站管理的健康百科新建一篇。文章标题使用与其他渠道相同的线上标题：由读稿 AI 按原稿整理，不用任务登记标题里的内测、平台和栏目标记。栏目固定为深度科普，备注留空，作者无特殊要求时写脉智爱健康，摘要留空则从正文取前 200 字。关联疾病由 Harness 阅读上游稿件后从疾病库选择。
   正文保留原稿的标题层级和排版。已有 HTML 保留 h1-h6、标题属性及其他样式；Word/PDF 按原稿恢复标题、段落、加粗、列表和表格等结构，不把标题统一改成普通段落，不新增原稿没有的标题。
3. 只提交一次。任务允许发布时，保存后立即上架，不再等待确认。
4. 上架后读取已上架站点，用文章 ID 拼接每个域名的 /article/<id>，把这些链接写入结果。不要按域名各发一遍。`;

const loginCheck = `- 自有站用账号里保存的登录名和密码调用 /api/admin/auth/login。接口返回 token 就是已登录。
- 已有绑定身份就沿用；没有绑定时，身份记登录名。
- 没有登录地址、登录名或密码，或密码被拒绝时，返回 login_required，说明要编辑账号凭证。不要打开浏览器，也不要再向用户要密码。
- 接口暂时连不上时不要改成 login_required。`;

const loginSteps = `1. 使用账号上保存的登录地址、登录名和密码。未配齐时提示编辑账号凭证，不要打开浏览器。
2. 发布或登录发现未登录时，直接用已保存的密码调用同一站点的 /api/admin/auth/login。不要再向用户要密码，也不要改走短信或扫码。
3. 登录成功后核对身份。密码被拒绝时停止，并提示编辑账号凭证。
4. 不改站点配置，不在登录过程中新建或发布内容。发布由接口完成。`;

export const site: ChannelPrompt = {
  channel: '自有站',
  publishMode: 'user-choice',
  loginUrl: 'https://wx-app01.medomino.com/admin/login?redirect=/form/list',
  loginSteps,
  loginCheck,
  publish,
};
