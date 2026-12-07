import type { ChannelPrompt } from './type.js';

const publish = `按顺序做，不要跳步。

1. 只用当前已经附着的浏览器，进入这个账号已登录的站点后台。不要改去 9301 或 9302。
2. 页面要求登录就停止，并按统一结果协议返回「需要重新登录」。
3. 先按标题在后台查重。已经有相同标题就停止，正文不同也停止，不要改标题再发；按统一结果协议说明同标题已存在。
4. 品牌是达克宁时，疾病必须同时包含足癣和体股癣。缺一个就不要提交；按统一结果协议说明疾病未选全。
5. 在编辑器里只提交一次。不要按域名再发一遍。
6. 任务写「只保存草稿」就只保存草稿。任务写「可以发布」才点一次发布。
7. 草稿模式按草稿列表确认保存成功，不要求公开 URL。发布模式按后台确认公开状态和精确标题，填写真实公开 URL；没有明确结果时按统一结果协议失败。`;

const loginCheck = `- 只检查账号配置的站点，不改去 9301 或 9302。登录页、验证页或公开首页返回 login_required。
- 只有站点后台内容管理可用且能观察到目标用户身份时才可 ready；没有身份依据就返回 login_required。`;

const loginSteps = `1. 使用账号配置的 login_url，禁止猜测域名、端口或站点后台路径。未配置地址时先提示补充。
2. 自有站和科普站没有统一登录表单，按实际页面选择账号密码登录；密码不可用时由 AI 根据实际页面选择短信或扫码，并向用户请求所需输入。遇到不支持的安全验证时说明原因并停止。
3. 只有出现站点后台导航、内容管理及当前用户身份，才核对预期账号标识；公开首页、欢迎页或只显示退出按钮不足以确认。
4. 不自动切换账号、不改站点配置、不新建或发布内容。`;

export const site: ChannelPrompt = {
  channel: '自有站',
  publishMode: 'user-choice',
  loginUrl: '',
  loginSteps,
  loginCheck,
  publish,
};

export const kepu: ChannelPrompt = {
  channel: '科普站',
  publishMode: 'user-choice',
  loginUrl: '',
  loginSteps,
  loginCheck,
  publish,
};
