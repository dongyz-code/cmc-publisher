import { canonicalChannel } from '@/store/tasks.js';
import { baijiahao } from './baijiahao.js';
import { douyin } from './douyin.js';
import { site } from './site.js';
import { sohu } from './sohu.js';
import { toutiao } from './toutiao.js';
import { wechat } from './wechat.js';

import type { ChannelPrompt } from './type.js';

const channels: ChannelPrompt[] = [
  sohu,
  toutiao,
  douyin,
  baijiahao,
  wechat,
  site,
];

const byName = new Map(channels.map((item) => [item.channel, item]));

export function getChannelPrompt(channel: string): ChannelPrompt {
  return (
    byName.get(canonicalChannel(channel)) ?? {
      channel,
      publishMode: 'disabled',
      disabledReason: '没有这个渠道的发布规则',
      loginUrl: '',
      loginPreference: 'password',
      loginSteps:
        '未配置该渠道的登录步骤。不要操作浏览器；检查时只能返回 login_required 并说明流程未配置。',
      publish: `该渠道未配置发布规则。不要打开发布页、保存草稿或发布；按统一结果协议报告「没有这个渠道的发布规则」。`,
      loginCheck: `没有这个渠道的登录判断。不得返回 ready。`,
    }
  );
}
