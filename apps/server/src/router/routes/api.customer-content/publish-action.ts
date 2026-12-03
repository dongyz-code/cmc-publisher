import { ApiError } from '@/configs/error.js';
import {
  accountDetail,
  checkAccount,
  closeAccount,
  createAccount,
  listAccounts,
  openAccount,
  removeAccount,
  updateAccount,
} from '@/hooks/customer-content/account.js';
import {
  createTask,
  listTasks,
  publishTask,
  removeTask,
  taskDetail,
  taskQueue,
} from '@/hooks/customer-content/task.js';
import { routeAPIHelper } from '@/router/utils.js';

import type { FastifyInstance } from 'fastify';
import type { TaskStore } from '@/store/tasks.js';
import type { PublishAction } from '@repo/types';

type HandlerExtra = {
  now: Date;
  ip: string;
  operator: string;
  nickname: string;
  userAgent: string;
};

type HandlerInput<Key extends keyof PublishAction> = HandlerExtra & {
  body: PublishAction[Key]['req'];
};

function createHandler(store: TaskStore) {
  return {
    async 'account.create'({ body, now }: HandlerInput<'account.create'>) {
      return { 'account.create': await createAccount(store, body, now) };
    },
    async 'account.list'({ body }: HandlerInput<'account.list'>) {
      return { 'account.list': await listAccounts(store, body) };
    },
    async 'account.detail'({ body }: HandlerInput<'account.detail'>) {
      return { 'account.detail': await accountDetail(store, body) };
    },
    async 'account.update'({ body }: HandlerInput<'account.update'>) {
      return { 'account.update': await updateAccount(store, body) };
    },
    async 'account.remove'({ body }: HandlerInput<'account.remove'>) {
      return { 'account.remove': await removeAccount(store, body) };
    },
    async 'account.open'({ body }: HandlerInput<'account.open'>) {
      return { 'account.open': await openAccount(store, body) };
    },
    async 'account.close'({ body }: HandlerInput<'account.close'>) {
      return { 'account.close': await closeAccount(store, body) };
    },
    async 'account.check'({ body }: HandlerInput<'account.check'>) {
      return { 'account.check': await checkAccount(store, body) };
    },
    async create({ body, now }: HandlerInput<'create'>) {
      return { create: await createTask(store, body, now) };
    },
    async publish({ body, now }: HandlerInput<'publish'>) {
      return { publish: await publishTask(store, body, now) };
    },
    async queue() {
      return { queue: await taskQueue(store) };
    },
    async list({ body }: HandlerInput<'list'>) {
      return { list: await listTasks(store, body) };
    },
    async detail({ body }: HandlerInput<'detail'>) {
      return { detail: await taskDetail(store, body) };
    },
    async remove({ body }: HandlerInput<'remove'>) {
      return { remove: await removeTask(store, body) };
    },
  };
}

function headerValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

/** 与 CMC-AI 的 action 路由相同：请求体只有一个 action 键，路由只负责分发。 */
export default routeAPIHelper({
  url: '/publish-action/',
  method: 'POST',
  async handler(this: FastifyInstance, request) {
    const handler = createHandler(this.taskStore);
    const raw = request.body;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError('参数异常');
    }
    const keys = Object.keys(raw);
    if (keys.length !== 1) throw new ApiError('参数异常');
    const key = keys[0] as keyof typeof handler;
    const action = handler[key];
    if (!action) throw new ApiError(`Unknown action: ${String(key)}`);
    const body = (raw as Record<string, unknown>)[key];
    return action({
      body,
      now: new Date(),
      ip: request.ip,
      operator: request.medoTokenPayload.user_id,
      nickname: '',
      userAgent: headerValue(request.headers['user-agent']),
    } as never);
  },
});
