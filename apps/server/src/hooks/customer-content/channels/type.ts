/** 一个渠道一段提示词。发布和登录检查各用自己的那段。 */
export type ChannelPrompt = {
  channel: string;
  publish: string;
  login: string;
};
