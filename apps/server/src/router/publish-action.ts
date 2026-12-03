import { randomUUID } from 'node:crypto';

import {
  allocateDebugPort,
  browserAlive,
  closeAccountBrowser,
  openAccountBrowser,
} from '../harness/browser-account.js';
import { ApiError } from '../errors.js';
import type { TaskStore } from '../store/tasks.js';
import type {
  PublishAction,
  PublishTaskStatus,
} from '@repo/types';

const STATUSES = new Set<PublishTaskStatus>([
  'draft',
  'pending',
  'running',
  'success',
  'failed',
  'cancelled',
]);

type HandlerExtra = {
  now: Date;
  ip: string;
  operator: string;
  nickname: string;
  userAgent: string;
};

type Handlers = {
  [key in keyof PublishAction]: (
    input: HandlerExtra & { body: PublishAction[key]['req'] },
  ) => Promise<{ [responseKey in key]: PublishAction[key]['resp'] }>;
};

function requiredText(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new ApiError('参数异常');
  return value.trim();
}

function optionalText(value: unknown) {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string') throw new ApiError('参数异常');
  const text = value.trim();
  return text || undefined;
}

function parseLimit(value: unknown) {
  if (!value || typeof value !== 'object') throw new ApiError('参数异常');
  const current = (value as { current?: unknown }).current;
  const size = (value as { size?: unknown }).size;
  if (typeof current !== 'number' || !Number.isInteger(current) || current < 1) {
    throw new ApiError('参数异常');
  }
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > 100) {
    throw new ApiError('参数异常');
  }
  return { current, size };
}

function isUniqueViolation(error: unknown) {
  return error instanceof Error && error.message.includes('UNIQUE');
}

export function createPublishHandlers(store: TaskStore): Handlers {
  return {
    async 'account.create'({ body, now }) {
      const name = requiredText(body?.name);
      const channel = requiredText(body?.channel);
      const brand = requiredText(body?.brand);
      if (body?.headless != null && typeof body.headless !== 'boolean') {
        throw new ApiError('参数异常');
      }
      const accountId = randomUUID();
      try {
        store.createAccount({
          account_id: accountId,
          name,
          channel,
          brand,
          headless: body?.headless !== false,
          now,
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new ApiError('账号已存在');
        throw error;
      }
      return { 'account.create': { account_id: accountId } };
    },

    async 'account.list'({ body }) {
      const limit = parseLimit(body?.limit);
      const form = body?.form;
      if (form != null && typeof form !== 'object') throw new ApiError('参数异常');
      return {
        'account.list': store.listAccounts({
          channel: optionalText(form?.channel),
          brand: optionalText(form?.brand),
          name: optionalText(form?.name),
          current: limit.current,
          size: limit.size,
        }),
      };
    },

    async 'account.detail'({ body }) {
      const accountId = requiredText(body?.account_id);
      const info = store.getAccount(accountId);
      if (!info) throw new ApiError('账号不存在');
      return { 'account.detail': { info } };
    },

    async 'account.update'({ body }) {
      const accountId = requiredText(body?.account_id);
      const name = optionalText(body?.name);
      if (body?.headless != null && typeof body.headless !== 'boolean') {
        throw new ApiError('参数异常');
      }
      if (!name && body?.headless == null) throw new ApiError('参数异常');
      try {
        const updated = store.updateAccount(accountId, {
          name,
          headless: body?.headless,
        });
        if (!updated) throw new ApiError('账号不存在');
      } catch (error) {
        if (isUniqueViolation(error)) throw new ApiError('账号已存在');
        throw error;
      }
      return { 'account.update': 'ok' };
    },

    async 'account.remove'({ body }) {
      const accountId = requiredText(body?.account_id);
      const info = store.getAccount(accountId);
      if (!info) throw new ApiError('账号不存在');
      if (store.hasActiveTask(accountId)) throw new ApiError('账号仍有排队任务');
      const runtime = store.getAccountRuntime(accountId);
      closeAccountBrowser(runtime?.browser_pid ?? null);
      store.removeAccount(accountId);
      return { 'account.remove': 'ok' };
    },

    async 'account.open'({ body }) {
      const accountId = requiredText(body?.account_id);
      const account = store.getAccount(accountId);
      if (!account) throw new ApiError('账号不存在');
      const runtime = store.getAccountRuntime(accountId);
      if (runtime?.endpoint && browserAlive(runtime.browser_pid)) {
        return { 'account.open': { endpoint: runtime.endpoint } };
      }
      const debugPort =
        runtime?.debug_port ?? (await allocateDebugPort(store.usedDebugPorts()));
      try {
        const opened = await openAccountBrowser({
          accountId,
          headless: account.headless,
          debugPort,
        });
        store.markBrowserOpen(accountId, opened);
        return { 'account.open': { endpoint: opened.endpoint } };
      } catch (error) {
        throw new ApiError(error instanceof Error ? error.message : '浏览器没有启动');
      }
    },

    async 'account.close'({ body }) {
      const accountId = requiredText(body?.account_id);
      const account = store.getAccount(accountId);
      if (!account) throw new ApiError('账号不存在');
      if (store.hasActiveTask(accountId)) throw new ApiError('任务正在执行');
      const runtime = store.getAccountRuntime(accountId);
      closeAccountBrowser(runtime?.browser_pid ?? null);
      store.markBrowserClosed(accountId);
      return { 'account.close': 'ok' };
    },

    async create({ body, now }) {
      const accountId = requiredText(body?.account_id);
      const account = store.getAccount(accountId);
      if (!account) throw new ApiError('账号不存在');
      const taskId = randomUUID();
      store.create({
        task_id: taskId,
        account_id: account.account_id,
        account_name: account.name,
        title: requiredText(body?.title),
        channel: account.channel,
        brand: account.brand,
        original_content: requiredText(body?.original_content),
        now,
      });
      return { create: { task_id: taskId } };
    },

    async publish({ body, now }) {
      const taskId = requiredText(body?.task_id);
      const task = store.get(taskId);
      if (!task) throw new ApiError('任务不存在');
      if (body?.submit != null && typeof body.submit !== 'boolean') {
        throw new ApiError('参数异常');
      }
      if (task.status === 'pending') throw new ApiError('任务已在队列中');
      if (task.status === 'running') throw new ApiError('任务正在执行');
      if (task.status === 'success') throw new ApiError('任务已发布');
      const queued = store.enqueue(taskId, body?.submit === true, now);
      if (!queued) throw new ApiError('任务正在执行');
      return { publish: { task_id: taskId, status: 'pending' } };
    },

    async queue() {
      return { queue: store.queue() };
    },

    async list({ body }) {
      const limit = parseLimit(body?.limit);
      const form = body?.form;
      if (form != null && typeof form !== 'object') throw new ApiError('参数异常');
      const status = optionalText(form?.status);
      if (status && !STATUSES.has(status as PublishTaskStatus)) {
        throw new ApiError('参数异常');
      }
      return {
        list: store.list({
          status: status as PublishTaskStatus | undefined,
          account_id: optionalText(form?.account_id),
          channel: optionalText(form?.channel),
          brand: optionalText(form?.brand),
          title: optionalText(form?.title),
          current: limit.current,
          size: limit.size,
        }),
      };
    },

    async detail({ body }) {
      const taskId = requiredText(body?.task_id);
      const info = store.get(taskId);
      if (!info) throw new ApiError('任务不存在');
      return { detail: { info } };
    },

    async remove({ body }) {
      const taskId = requiredText(body?.task_id);
      const info = store.get(taskId);
      if (!info) throw new ApiError('任务不存在');
      if (info.status === 'running') throw new ApiError('任务正在执行');
      if (info.status === 'pending' || info.status === 'draft' || info.status === 'failed') {
        store.cancel(taskId);
      }
      return { remove: 'ok' };
    },
  };
}

export async function handlePublishAction(
  raw: unknown,
  extra: HandlerExtra,
  store: TaskStore,
) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApiError('参数异常');
  }
  const keys = Object.keys(raw);
  if (keys.length !== 1) throw new ApiError('参数异常');
  const key = keys[0] as keyof PublishAction;
  const handlers = createPublishHandlers(store);
  const handler = handlers[key];
  if (!handler) throw new ApiError(`Unknown action: ${String(key)}`);
  const body = (raw as Record<string, unknown>)[key];
  return handler({ ...extra, body: body as never });
}
