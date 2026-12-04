import type { ChannelPrompt } from './type.js';

export const sohu: ChannelPrompt = {
  channel: '搜狐',
  loginUrl: 'https://mp.sohu.com/',
  publish: `按顺序做，不要跳步。

1. 只用当前已经附着的浏览器。不要新开窗口去登录，不要切换账号。
2. 地址是 https://mp.sohu.com/ 并且页面出现「登录」，或地址里出现 clientAuth，就停止。status 写 failed，error_message 写「需要重新登录」。
3. 公开首页和后台同时开着时，关掉公开首页，只留这个账号的后台页。停在公开首页上写稿会报编辑器没准备好。
4. 从后台打开发文页。发文页地址里要出现 addarticle。不要在公开首页上写稿。
5. 标题按任务标题原文填入。
6. 正文用 text/html 写入编辑器。不要用 text/plain，也不要把正文粘成纯文本，否则 h2 这类层级会被洗掉。
7. 看编辑器上还能发几篇。是 0，或者页面停在 addarticle?contentStatus=1 且不能提交，就不要点发布。status 写 failed，error_message 写「今日额度已用完」。这个账号一天最多 5 篇，以编辑器上剩余篇数为准。把编辑器上显示的剩余篇数记下来（看不到就记 null），后面写结果 JSON 时填入 remaining_quota。
8. 任务写「只保存草稿」就只保存草稿。任务写「可以发布」才点一次发布。一篇只提交一次，不要为手机站再发一遍。
9. 到后台用精确标题核对这篇文章的 ID。不要用模糊标题。url 写后台给出的文章地址。对不上就写 failed，不要写 success。`,
  login: `1. 看当前附着浏览器的地址。
2. 地址是 https://mp.sohu.com/ 并且页面出现「登录」，或地址里出现 clientAuth，login_status 写 login_required，error_message 写「需要重新登录」。
3. 只有停在这个账号已登录的后台页，login_status 才写 ready。`,
};
