import type { ChannelPrompt } from './type.js';

export const baijiahao: ChannelPrompt = {
  channel: '百家号',
  loginUrl: 'https://baijiahao.baidu.com/',
  publish: `百家号当前暂停发布。

1. 不要打开百家号编辑器，不要点发布，不要保存草稿。
2. status 写 failed，error_message 写「百家号暂停发布」。
3. 不要把预览地址写成 url。文章地址的形态是 http://baijiahao.baidu.com/s?id= 后面接 19 位数字，这次也不要去抓。`,
  login: `1. 看当前附着浏览器是不是这个账号已登录的百家号后台。
2. 停在登录页、二维码或短信验证，login_status 写 login_required，error_message 写「需要重新登录」。
3. 只有后台已登录，login_status 才写 ready。这次检查完不要发布。`,
};
