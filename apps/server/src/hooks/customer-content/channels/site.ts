import type { ChannelPrompt } from './type.js';

const publish = `按顺序做，不要跳步。

1. 只用当前已经附着的浏览器，进入这个账号已登录的站点后台。不要改去 9301 或 9302。
2. 页面要求登录就停止。status 写 failed，error_message 写「需要重新登录」。
3. 先按标题在后台查重。已经有相同标题就停止，正文不同也停止，不要改标题再发。status 写 failed，error_message 写「同标题已存在」。
4. 品牌是达克宁时，疾病必须同时包含足癣和体股癣。缺一个就不要提交。status 写 failed，error_message 写「达克宁疾病未选全」。
5. 在编辑器里只提交一次。不要按域名再发一遍。
6. 任务写「只保存草稿」就只保存草稿。任务写「可以发布」才点一次发布。
7. url 写后台保存后给出的文章地址。没给出地址就留空，不要编。`;

const login = `1. 看当前附着浏览器是不是这个账号已登录的站点后台。不要改去 9301 或 9302。
2. 停在登录页、二维码或短信验证，login_status 写 login_required，error_message 写「需要重新登录」。
3. 只有后台已登录，login_status 才写 ready。`;

export const site: ChannelPrompt = {
  channel: '自有站',
  loginUrl: '',
  publish,
  login,
};

export const kepu: ChannelPrompt = {
  channel: '科普站',
  loginUrl: '',
  publish,
  login,
};
