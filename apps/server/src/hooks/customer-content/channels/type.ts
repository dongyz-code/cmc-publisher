/** 一个渠道一段提示词。发布和登录检查各用自己的那段。 */
export type ChannelPrompt = {
  channel: string;
  /** 平台登录页默认地址。自有站等由账号的 login_url 字段覆盖。 */
  loginUrl: string;
  publish: string;
  login: string;
};
