import type { ChannelPrompt } from './type.js';

export const baijiahao: ChannelPrompt = {
  channel: '百家号',
  publishMode: 'disabled',
  disabledReason: '百家号暂停发布',
  loginUrl: 'https://baijiahao.baidu.com/',
  authHosts: ['passport.baidu.com'],
  loginSteps: `1. 打开百家号入口后点“登录/注册百家号”，打开真正的登录弹窗；不要把宣传页创作中心二维码当登录码。
2. 在百度账号密码（手机号/用户名/邮箱+密码）、短信快捷登录、百度 App 扫码中选择实际方式。短信发送/密码操作可能触发安全验证；百度商业账号入口首期不支持。
3. 百度 Passport 登录后仍可能要求选择百家号、注册/入驻、补资质或处理账号状态。按页面要求由用户完成，不能把百度账号认证成功当ready。
4. 最终进入百家号创作管理后台，核对目标百家号名称/ID和内容管理。账号登录就绪不代表可以发布；该渠道发布功能当前停用。`,
  publish: `百家号当前暂停发布。不得打开编辑器、创建/保存草稿或公开发布。停止并按统一结果协议说明“百家号暂停发布”。不要把预览地址写成公开文章 URL。`,
  loginCheck: `- 入口首页/登录弹窗、百度 Passport 验证、账号选择、注册确认、入驻/资质或受限状态页都返回 login_required，并写明具体页面。
- 百度账号已认证不等于百家号后台已可用。只有目标百家号身份核对成功且创作/内容管理后台可用才可 ready。此只读检查不得发布；百家号发布仍停用。`,
};
