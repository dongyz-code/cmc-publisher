import { axios, reTryFunc } from '@m170/utils/node';
import { ROOT } from '@/configs/env.js';

import type { PublishTaskInfo } from '@repo/types';

const PATH = '/api/interface/publish-status-callback';
const TIMEOUT_MS = 10_000;
/** 首次失败后的重试次数。加上第一次发送，一共 3 次。 */
const RETRY_COUNT = 2;
const RETRY_INTERVAL_MS = 1_000;
const NO_RETRY = new Set(['参数异常', '发布任务关联不一致']);
let missingConfigLogged = false;

export type StatusPushBody = {
  task_id: string;
  channel: string;
  title: string;
  submit: boolean;
  status: PublishTaskInfo['status'];
  url: string | null;
  error_message: string | null;
  account_id: string | null;
  account_name: string | null;
  brand: string | null;
  last_update_timestamp: string | null;
};

export type StatusPushConfig = {
  baseUrl: string;
  appId: string;
  appSecret: string;
};

type PushResponse = {
  data?: { accepted?: boolean };
  error?: { code?: number; msg?: string };
};

export function statusPushConfig(
  source: {
    baseUrl?: string;
    'app-id'?: string;
    'app-secret'?: string;
  } | null | undefined = ROOT.cmc,
): StatusPushConfig | null {
  const baseUrl = source?.baseUrl?.trim() ?? '';
  const appId = source?.['app-id']?.trim() ?? '';
  const appSecret = source?.['app-secret']?.trim() ?? '';
  if (!baseUrl || !appId || !appSecret) return null;
  return { baseUrl, appId, appSecret };
}

/** 只组回调字段。正文留在发布服务，不进这次 HTTP 请求。 */
export function statusPushBody(task: PublishTaskInfo): StatusPushBody {
  const message = task.error_message?.trim() || null;
  return {
    task_id: task.task_id,
    channel: task.channel,
    title: task.title,
    submit: task.submit === true,
    status: task.status,
    url: task.url?.trim() || null,
    error_message: message ? message.slice(0, 4_000) : null,
    account_id: task.account_id,
    account_name: task.account_name,
    brand: task.brand?.trim() || null,
    last_update_timestamp: task.last_update_timestamp,
  };
}

function classify(body: PushResponse): 'ok' | 'drop' | 'retry' {
  if (body.data?.accepted === true) return 'ok';
  if (body.data?.accepted === false) return 'drop';
  const message = body.error?.msg ?? '';
  if (NO_RETRY.has(message)) return 'drop';
  if (message === '身份认证失败' || body.error?.code === 401) return 'retry';
  return 'retry';
}

function dropReason(body: PushResponse) {
  if (body.error?.msg) return body.error.msg;
  if (body.data?.accepted === false) return 'accepted false';
  return 'invalid response';
}

export function statusCallbackUrl(baseUrl: string) {
  return axios.getUri({ baseURL: baseUrl, url: PATH });
}

function asPushResponse(data: unknown): PushResponse {
  if (!data) return {};
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as PushResponse;
    } catch {
      return {};
    }
  }
  if (typeof data === 'object') return data as PushResponse;
  return {};
}

type StatusPost = (
  url: string,
  data: StatusPushBody,
  config: {
    baseURL: string;
    timeout: number;
    headers: { Authorization: string };
    validateStatus: () => boolean;
  },
) => Promise<{ status: number; data: unknown }>;

async function postCallback(
  task: PublishTaskInfo,
  config: StatusPushConfig,
  request: StatusPost,
): Promise<string | undefined> {
  const payload = statusPushBody(task);
  const authorization = `Basic ${Buffer.from(`${config.appId}:${config.appSecret}`).toString('base64')}`;
  const response = await request(PATH, payload, {
    baseURL: config.baseUrl,
    timeout: TIMEOUT_MS,
    headers: { Authorization: authorization },
    validateStatus: () => true,
  });
  let body = asPushResponse(response.data);
  if (response.status === 401) {
    const message = body.error?.msg || '身份认证失败';
    body = { error: { code: 401, msg: message } };
  }
  const result = classify(body);
  if (result === 'ok') return undefined;
  if (result === 'drop') return dropReason(body);
  const message = body.error?.msg || String(response.status);
  throw new Error(message);
}

export async function pushPublishStatus(
  task: PublishTaskInfo,
  options: {
    config?: StatusPushConfig | null;
    post?: StatusPost;
    log?: (message: string) => void;
  } = {},
) {
  const config = options.config === undefined ? statusPushConfig() : options.config;
  const log = options.log ?? ((message) => console.error(message));
  if (!config) {
    if (!missingConfigLogged) {
      missingConfigLogged = true;
      log('publish status push skipped: CMC callback is not configured');
    }
    return;
  }
  const request = options.post ?? axios.post;
  const postCallbackRetry = reTryFunc(postCallback, {
    label: 'publish status push',
    count: RETRY_COUNT,
    duration: RETRY_INTERVAL_MS,
    retryErrorHandle({ error, reTryCount }) {
      log(
        `publish status push retry ${task.task_id}: ${error.message} (${reTryCount}/${RETRY_COUNT})`,
      );
    },
  });
  try {
    const dropped = await postCallbackRetry(task, config, request);
    if (dropped) log(`publish status push dropped ${task.task_id}: ${dropped}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'network error';
    log(`publish status push failed ${task.task_id}: ${message}`);
  }
}
