import type { ChannelPrompt } from './type.js';

export const toutiao: ChannelPrompt = {
  channel: '今日头条',
  loginUrl: 'https://mp.toutiao.com/',
  publish: `按顺序做，不要跳步。

1. 只用当前已经附着的浏览器。页面要求登录、扫码或短信验证就停止。status 写 failed，error_message 写「需要重新登录」。
2. 从已登录的头条号后台打开发文页。不要停在公开首页上写稿。
3. 线上标题不超过 30 个字。任务标题不超过 30 个字时，线上标题用任务标题原文。超过 30 个字且任务里给了副标题就用副标题；没有给副标题就根据标题和正文自己拟一个不超过 30 字的线上标题，不要直接截断。
4. 正文有两处：HTML 正文原样写入，不要做反转义。纯文本正文先把 HTML 实体反转义，再写入纯文本框。
5. 看编辑器上还能发几篇。是 0 就不要点发布。status 写 failed，error_message 写「今日额度已用完」。这个账号一天最多 20 篇，以编辑器上剩余篇数为准。把编辑器上显示的剩余篇数记下来（看不到就记 null），后面写结果 JSON 时填入 remaining_quota。
6. 任务写「只保存草稿」就只保存草稿。任务写「可以发布」才点一次发布。
7. 到内容管理里用精确标题核对这篇文章。url 写内容管理里这篇文章的地址。对不上就写 failed，不要写 success。`,
  login: `1. 看当前附着浏览器是不是这个账号已登录的头条号后台。
2. 停在登录页、二维码或短信验证，login_status 写 login_required，error_message 写「需要重新登录」。
3. 只有后台已登录，login_status 才写 ready。`,
};
