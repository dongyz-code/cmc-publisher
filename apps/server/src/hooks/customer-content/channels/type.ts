/** 一个渠道一段提示词。发布和登录检查各用自己的那段。 */
export type ChannelPrompt = {
  channel: string;
  /** Each channel may restrict the requested publish action. */
  publishMode: 'user-choice' | 'draft-only' | 'disabled';
  /** Why the channel is disabled before a browser task is started. */
  disabledReason?: string;
  /** 平台登录页默认地址。自有站等由账号的 login_url 字段覆盖。 */
  loginUrl: string;
  /** 启动登录时优先尝试的页面方式；ready 仍需身份核验。 */
  loginPreference?: 'password' | 'qr';
  publish: string;
  /** Browser-only read-only rules for deciding ready vs login_required. */
  loginCheck: string;
  /** Exact user-facing steps shown by CMC-AI; browser task must not execute them. */
  loginSteps: string;
  /** 登录可能跳转的官方认证域名，仅用于保留正在进行的人工验证页面。 */
  authHosts?: string[];
};
