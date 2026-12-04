import { baijiahao } from './baijiahao.js';
import { douyin } from './douyin.js';
import { kepu, site } from './site.js';
import { sohu } from './sohu.js';
import { toutiao } from './toutiao.js';
import { wechat } from './wechat.js';

import type { ChannelPrompt } from './type.js';

const channels: ChannelPrompt[] = [sohu, toutiao, douyin, baijiahao, wechat, site, kepu];

const byName = new Map(channels.map((item) => [item.channel, item]));

export function getChannelPrompt(channel: string): ChannelPrompt {
  return (
    byName.get(channel) ?? {
      channel,
      loginUrl: '',
      publish: `- 没有这个渠道的发布规则。不要打开发布页，不要保存草稿。status 写 failed，error_message 写「没有这个渠道的发布规则」。`,
      login: `- 没有这个渠道的登录判断。看到登录页、二维码或短信验证就是未登录。`,
    }
  );
}
