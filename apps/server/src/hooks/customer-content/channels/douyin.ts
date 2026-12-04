import type { ChannelPrompt } from './type.js';

export const douyin: ChannelPrompt = {
  channel: '抖音',
  loginUrl: 'https://creator.douyin.com/',
  publish: `按顺序做，不要跳步。

1. 只用当前已经附着的浏览器，先打开这个账号的作品页。作品页要求登录就停止。status 写 failed，error_message 写「需要重新登录」。
2. 从作品页进入图文发布。不要发成视频。
3. 图文标题不超过 20 个字。任务标题超过 20 个字时，根据任务标题和正文自己拟一个不超过 20 字的图文标题，不要直接截断。
4. 摘要不超过 30 个字。任务里没给摘要就自己拟。
5. 话题正好 5 个。任务里给了话题就用给的；没给就根据正文自行生成 5 个合适的话题，用药品通用名或疾病名，不用品牌名。少一个或多一个都不要提交。
6. 不要写入竞品药品的商品名。正文里已经有竞品药名就停止，不要改药名，也不要发布。status 写 failed，error_message 写「正文含竞品药名」。
7. 这个账号一天最多 10 篇。编辑器显示还能发 0 篇就不要点发布。status 写 failed，error_message 写「今日额度已用完」。把编辑器上显示的剩余篇数记下来（看不到就记 null），后面写结果 JSON 时填入 remaining_quota。
8. 任务写「只保存草稿」就只保存草稿。任务写「可以发布」才点一次发布。
9. 成功时 url 必须是作品地址，路径是 /note/ 后面紧接 19 位数字。用精确标题在作品页核对。对不上这个地址就写 failed，不要写 success。`,
  login: `1. 打开这个账号的作品页。
2. 作品页要求登录、出二维码或短信验证，login_status 写 login_required，error_message 写「需要重新登录」。
3. 作品页已经是这个账号的已登录作品列表，login_status 才写 ready。`,
};
