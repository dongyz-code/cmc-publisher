/**
 * 与 CMC-AI 的 ApiMultAction 相同：一次请求只带一个 action 键。
 * HTTP 成功体是 { data: { [action]: resp } }，失败体是 { error: { code, msg } }。
 */
export type PublishTaskStatus =
  | 'draft'
  | 'pending'
  | 'running'
  | 'success'
  | 'failed'
  | 'cancelled'
  | 'login_required';

export type BrowserStatus = 'closed' | 'open';

/** unknown 还没探过。ready 可以发。login_required 要等人重新登录，不能发。 */
export type LoginStatus = 'unknown' | 'ready' | 'login_required';

export type PublishAccount = {
  account_id: string;
  name: string;
  channel: string;
  brand: string;
  headless: boolean;
  browser_status: BrowserStatus;
  login_status: LoginStatus;
  login_checked_at: string | null;
  endpoint: string | null;
  debug_port: number | null;
  create_timestamp: string;
  last_update_timestamp: string;
};

export type PublishTaskInfo = {
  task_id: string;
  account_id: string;
  account_name: string;
  title: string;
  channel: string;
  brand: string;
  original_content: string;
  submit: boolean;
  status: PublishTaskStatus;
  url: string | null;
  error_message: string | null;
  queued_at: string | null;
  create_timestamp: string;
  last_update_timestamp: string;
};

export type PublishTaskListItem = Omit<PublishTaskInfo, 'original_content'>;

export type PublishAction = {
  'account.create': {
    req: {
      name: string;
      channel: string;
      brand: string;
      headless?: boolean;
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
      headless?: boolean;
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
  /** 附着到该账号浏览器，用 Harness 看当前是不是已登录。不输入密码，不发布。 */
  'account.check': {
    req: { account_id: string };
    resp: {
      login_status: Exclude<LoginStatus, 'unknown'>;
      error_message: string | null;
    };
  };
  create: {
    req: {
      account_id: string;
      title: string;
      original_content: string;
    };
    resp: { task_id: string };
  };
  publish: {
    req: {
      task_id: string;
      /** 默认 false，入队后只保存草稿。true 才允许提交发布。 */
      submit?: boolean;
    };
    resp: { task_id: string; status: 'pending' | 'login_required' };
  };
  queue: {
    req: Record<string, never>;
    resp: {
      running: PublishTaskListItem[];
      pending: PublishTaskListItem[];
    };
  };
  list: {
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
  detail: {
    req: { task_id: string };
    resp: { info: PublishTaskInfo };
  };
  remove: {
    req: { task_id: string };
    resp: 'ok';
  };
};
