/**
 * 与 CMC-AI 的 ApiMultAction 相同：一次请求只带一个 action 键。
 * HTTP 成功体是 { data: { [action]: resp } }，失败体是 { error: { code, msg } }。
 */
export type PublishTaskStatus =
  'pending' | 'running' | 'reviewing' | 'success' | 'failed';

/** Result after execution; reviewing means public submission was accepted. */
export type PublishResultStatus = Extract<
  PublishTaskStatus,
  'reviewing' | 'success' | 'failed'
>;

export type BrowserStatus = 'closed' | 'open';

/** unknown 还没探过。ready 可以发。login_required 要等人重新登录，不能发。 */
export type LoginStatus = 'unknown' | 'ready' | 'login_required';

/** 登录停在哪个环节。 */
export type LoginBlock = 'password' | 'sms' | 'qr' | 'captcha';

export type LoginStage =
  | 'preparing'
  | 'requesting_code'
  | 'request_phone'
  | 'confirm_sms'
  | 'request_password'
  | 'request_code'
  | 'waiting_qr_scan'
  | 'waiting_phone_confirm'
  | 'waiting_captcha'
  | 'select_account'
  | 'checking_identity'
  | 'unsupported_challenge'
  | 'account_setup_required'
  | 'ready'
  | 'failed'
  | 'expired'
  | 'cancelled';

export type LoginRequiredAction =
  | 'none'
  | 'provide_password'
  | 'provide_phone'
  | 'confirm_sms'
  | 'provide_code'
  | 'scan_qr'
  | 'confirm_on_phone'
  | 'select_account'
  | 'solve_captcha'
  | 'unsupported_challenge';

export type LoginSessionSnapshot = {
  account_id: string;
  session_id: string;
  status: 'active' | 'ready' | 'failed' | 'cancelled' | 'expired';
  stage: LoginStage;
  version: number;
  required_action: LoginRequiredAction;
  pending_request_id: string | null;
  message: string;
  scan_app: string | null;
  qr_image: string | null;
  qr_version: number;
  qr_created_at: string | null;
  account_identity: string | null;
  account_options: string[];
  expires_at: string;
};

export type PublishAccount = {
  account_id: string;
  name: string;
  channel: string;
  /** Optional custom login URL for self-hosted channels. */
  login_url: string | null;
  /** 登录成功后从平台页面自动识别并绑定。 */
  login_identity: string | null;
  login_status: LoginStatus;
  login_block: LoginBlock | null;
  login_checked_at: string | null;
  /** 每日发布上限（账号覆盖值）。null=用渠道默认，0=暂停该账号。 */
  daily_quota: number | null;
  /** 最近一次从平台页面实际读到的剩余配额；null=尚未观测。 */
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
  /** 上传的原始文件路径。不入库；运行时复制进 Harness 工作目录后再交给模型读取。 */
  file_path?: string | null;
  submit: boolean;
  status: PublishTaskStatus;
  url: string | null;
  error_message: string | null;
  queued_at: string | null;
  create_timestamp: string;
  last_update_timestamp: string;
  /** Internal worker marker: inspect an accepted publication without submitting again. */
  review_only?: boolean;
};

export type PublishTaskListItem = Omit<
  PublishTaskInfo,
  'content_html' | 'content_text'
>;

/** export.accounts 的一行。不含凭证、Cookie、端口、进程号或浏览器状态。 */
export type ExportAccount = {
  account_id: string;
  name: string;
  channel: string;
  /** Automatically detected after a successful platform identity check. */
  login_identity: string | null;
  login_status: LoginStatus;
  login_block: LoginBlock | null;
  login_checked_at: string | null;
  /** login_block = qr 时是 Base64 PNG，其余为 null。 */
  qr_image: string | null;
};

/** export.tasks 的一行，CMC-AI polls this to sync status and returned URLs. */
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
  request_id?: string;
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
      /** 代填登录用。 */
      login_name?: string;
      password?: string;
      /** 自有站等渠道的登录页地址。 */
      login_url?: string;
      /** 每日发布上限（账号覆盖值）。不传=用渠道默认。 */
      daily_quota?: number | null;
    };
    resp: { account_id: string };
  };
  'account.list': {
    req: {
      form?: {
        channel?: string;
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
  /** 打开人工登录窗口，不填写账号、密码或验证码。 */
  'account.login': {
    req: { account_id: string };
    resp: {
      login_status: Exclude<LoginStatus, 'unknown'>;
      login_block: LoginBlock | null;
      error_message: string | null;
      /** login_block = qr 时给出 Base64 PNG。 */
      qr_image: string | null;
      login_instructions: string;
    };
  };
  'account.login.start': {
    req: { account_id: string };
    resp: LoginSessionSnapshot;
  };
  'account.login.status': {
    req: { account_id: string; session_id: string };
    resp: LoginSessionSnapshot;
  };
  'account.login.respond': {
    req: {
      account_id: string;
      session_id: string;
      pending_request_id: string;
      version: number;
      /** 密码、手机号、验证码或账号选项；confirm_sms 时无需提供。 */
      value?: string;
      /** required_action 为 confirm_sms 时，用户点击确认发送后传 true。 */
      confirmed?: boolean;
      login_name?: string;
    };
    resp: LoginSessionSnapshot;
  };
  'account.login.cancel': {
    req: { account_id: string; session_id: string; version: number };
    resp: LoginSessionSnapshot;
  };
  /** 兼容旧客户端；返回请在发布机浏览器中填写的提示，不代填验证码。 */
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
      qr_image: string | null;
      login_instructions: string;
    };
  };
  'task.enqueue': {
    req: TaskEnqueueBody;
    resp: { task_id: string; status: PublishTaskStatus };
  };
  'task.queue': {
    req: Record<string, never>;
    resp: {
      running: PublishTaskListItem[];
      pending: PublishTaskListItem[];
    };
  };
  'task.reorder': {
    req: {
      task_id: string;
      direction: 'up' | 'down' | 'top';
      neighbor_id?: string;
    };
    resp: PublishAction['task.queue']['resp'];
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
  /** 失败任务重新入队。已在队列中的原样返回，正在执行或已完成的不重复发布。 */
  'task.retry': {
    req: { task_id: string };
    resp: { task_id: string; status: PublishTaskStatus };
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
