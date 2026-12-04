import type { ChannelPrompt } from './type.js';

export const wechat: ChannelPrompt = {
  channel: '微信公众号',
  loginUrl: 'https://mp.weixin.qq.com/',
  publish: `按顺序做，不要跳步。

1. 只用当前已经附着的浏览器，进入这个账号已登录的公众号后台。页面要求登录或扫码就停止。status 写 failed，error_message 写「需要重新登录」。
2. 新建一篇图文，写入任务标题和正文。
3. 封面用这一篇自己的封面。任务里给了封面就用给的。没给时优先用正文第一张图片作为封面；正文没有图片就从公众号素材库选一张与正文内容相关的图片。品牌是法赞、雷考或达克宁时，才可以使用该品牌的预设封面。其他品牌不要套预设封面。
4. 只保存草稿。不要点击发表。任务写了「可以发布」也不要点发表。
5. 不要打开 appmsgpublish?sub=list，那是用户自己发表之后补公开链接用的。
6. 草稿没有公开链接。保存成功时 status 写 success，url 留空。`,
  login: `1. 看当前附着浏览器是不是这个账号已登录的公众号后台。
2. 停在登录页、二维码或短信验证，login_status 写 login_required，error_message 写「需要重新登录」。
3. 只有后台已登录，login_status 才写 ready。不要发表文章。`,
};
