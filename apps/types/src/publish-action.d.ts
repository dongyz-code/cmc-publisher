/**
 * 与 CMC-AI 的 ApiMultAction 相同：一次请求只带一个 action 键。
 * HTTP 成功体是 { data: { [action]: resp } }，失败体是 { error: { code, msg } }。
 */
export type PublishTaskStatus = 'pending' | 'running' | 'success' | 'failed';

export type BrowserStatus = 'closed' | 'open';

/** unknown 还没探过。ready 可以发。login_required 要等人重新登录，不能发。 */
export type LoginStatus = 'unknown' | 'ready' | 'login_required';

/** 登录停在哪个环节。 */
export type LoginBlock = 'password' | 'sms' | 'qr' | 'captcha';

export type PublishAccount = {
  account_id: string;
  name: string;
  channel: string;
  brand: string;
  /** 登录页地址。平台渠道有默认值，自有站由调用方提供。 */
  login_url: string | null;
  headless: boolean;
  browser_status: BrowserStatus;
  login_status: LoginStatus;
  login_block: LoginBlock | null;
  login_checked_at: string | null;
  endpoint: string | null;
  debug_port: number | null;
  /** 每日发布上限（账号覆盖值）。null=用渠道默认，0=暂停该账号。 */
  daily_quota: number | null;
  /** 预估剩余配额（从 Harness 观测值矫正）。null=尚未观测。 */
  quota_remaining: number | null;
  /** 配额观测日期 YYYY-MM-DD（北京时间）。null=尚未观测。 */
  quota_day: string | null;
  create_timestamp: string;
  last_update_timestamp: string;
};

export type PublishTaskInfo = {
  task_id: string;
  /** 选号前为空。 */
  account_id: string | null;
  account_name: string | null;
  title: string;
  /** 头条线上标题超 30 字时用的副标题。 */
  subtitle: string | null;
  channel: string;
  brand: string;
  content_html: string;
  content_text: string;
  /** 抖音话题，正好 5 个。 */
  tags: string[] | null;
  /** 抖音摘要，不超过 30 字。 */
  summary: string | null;
  /** 微信封面，路径或 URL。 */
  cover: string | null;
  /** 上传的原始文件路径（不入库，仅运行时传递给 writeTaskFile）。 */
  file_path?: string | null;
  submit: boolean;
  status: PublishTaskStatus;
  url: string | null;
  error_message: string | null;
  queued_at: string | null;
  create_timestamp: string;
  last_update_timestamp: string;
};

export type PublishTaskListItem = Omit<
  PublishTaskInfo,
  'content_html' | 'content_text'
>;

/** export.accounts 的一行。不含密码、验证码、Cookie、端口和进程号。 */
export type ExportAccount = {
  account_id: string;
  name: string;
  channel: string;
  brand: string;
  browser_status: BrowserStatus;
  login_status: LoginStatus;
  login_block: LoginBlock | null;
  login_checked_at: string | null;
  /** login_block = qr 时是 Base64 PNG，其余为 null。 */
  qr_image: string | null;
};

/** export.tasks 的一行。 */
export type ExportTask = {
  task_id: string;
  channel: string;
  brand: string;
  title: string;
  account_id: string | null;
  account_name: string | null;
  status: PublishTaskStatus;
  url: string;
  error_message: string | null;
  queued_at: string | null;
};

export type TaskEnqueueBody = {
  channel: string;
  title: string;
  /** 正文 HTML。与 upload_id 二选一，upload_id 优先。 */
  content_html?: string;
  /** 上传文件的 ID（来自 POST /api/publish-file，Word/PDF 原文件）。与 content_html 二选一。 */
  upload_id?: string;
  /** 选填。发布机侧 AI 无法可靠推断时的兜底。 */
  brand?: string;
  content_text?: string;
  /** 今日头条：不传时由 AI 生成。 */
  subtitle?: string;
  /** 抖音：不传时由 AI 生成。 */
  tags?: string[];
  /** 抖音：不传时由 AI 生成。 */
  summary?: string;
  /** 微信公众号：不传时由 AI 从素材库选择。 */
  cover?: string;
  /** 默认 false 只保存草稿，true 才允许真正提交。 */
  submit?: boolean;
};

export type PublishAction = {
  'account.create': {
    req: {
      name: string;
      channel: string;
      brand: string;
      /** 代填登录用。 */
      login_name?: string;
      password?: string;
      /** 自有站等渠道的登录页地址。 */
      login_url?: string;
      headless?: boolean;
      /** 每日发布上限（账号覆盖值）。不传=用渠道默认。 */
      daily_quota?: number | null;
    };
    resp: { account_id: string };
  };
  'account.list': {
    req: {
      form?: {
        channel?: string;
        brand?: string;
        name?: string;
        login_status?: LoginStatus | '';
      };
      limit: { current: number; size: number };
    };
    resp: {
      list: PublishAccount[];
      count: number;
    };
  };
  'account.detail': {
    req: { account_id: string };
    resp: { info: PublishAccount };
  };
  'account.update': {
    req: {
      account_id: string;
      name?: string;
      login_name?: string;
      password?: string;
      login_url?: string;
      headless?: boolean;
      /** 每日发布上限（账号覆盖值）。不传=保持现有值，null=改为用渠道默认，0=暂停账号。 */
      daily_quota?: number | null;
    };
    resp: 'ok';
  };
  'account.remove': {
    req: { account_id: string };
    resp: 'ok';
  };
  'account.open': {
    req: { account_id: string };
    resp: { endpoint: string };
  };
  'account.close': {
    req: { account_id: string };
    resp: 'ok';
  };
  /** 代填账号密码。停住时写 login_block，二维码截图存 static/temp。 */
  'account.login': {
    req: { account_id: string };
    resp: {
      login_status: Exclude<LoginStatus, 'unknown'>;
      login_block: LoginBlock | null;
      error_message: string | null;
      /** login_block = qr 时给出 Base64 PNG。 */
      qr_image: string | null;
    };
  };
  /** 调用方把收到的短信码或邮箱码交来，本服务填进浏览器后探活。 */
  'account.submit-code': {
    req: { account_id: string; code: string };
    resp: {
      login_status: Exclude<LoginStatus, 'unknown'>;
      login_block: LoginBlock | null;
      error_message: string | null;
    };
  };
  /** 只探活，不填、不发。 */
  'account.check': {
    req: { account_id: string };
    resp: {
      login_status: Exclude<LoginStatus, 'unknown'>;
      login_block: LoginBlock | null;
      error_message: string | null;
    };
  };
  'task.enqueue': {
    req: TaskEnqueueBody;
    resp: { task_id: string; status: 'pending' };
  };
  'task.queue': {
    req: Record<string, never>;
    resp: {
      running: PublishTaskListItem[];
      pending: PublishTaskListItem[];
    };
  };
  'task.list': {
    req: {
      form?: {
        status?: PublishTaskStatus | '';
        account_id?: string;
        channel?: string;
        brand?: string;
        title?: string;
      };
      limit: { current: number; size: number };
    };
    resp: {
      list: PublishTaskListItem[];
      count: number;
    };
  };
  'task.detail': {
    req: { task_id: string };
    resp: { info: PublishTaskInfo };
  };
  'task.remove': {
    req: { task_id: string };
    resp: 'ok';
  };
  'export.accounts': {
    req: Record<string, never>;
    resp: { list: ExportAccount[] };
  };
  'export.tasks': {
    req: Record<string, never>;
    resp: { list: ExportTask[] };
  };
};
