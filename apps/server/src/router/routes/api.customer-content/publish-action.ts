import { ApiError } from '@/configs/error.js';
import { checkAccount } from '@/hooks/channel-login/check.js';
import { loginAccount, submitCode } from '@/hooks/channel-login/login.js';
import {
  cancelLoginSession,
  getLoginSessionStatus,
  respondLoginSession,
  startLoginSession,
} from '@/hooks/channel-login/session.js';
import {
  accountDetail,
  closeAccount,
  createAccount,
  listAccounts,
  openAccount,
  removeAccount,
  updateAccount,
} from '@/hooks/customer-content/account.js';
import {
  exportAccounts,
  exportTasks,
} from '@/hooks/customer-content/export.js';
import {
  enqueueTask,
  listTasks,
  moveTask,
  removeTask,
  retryTask,
  taskDetail,
  taskQueue,
} from '@/hooks/customer-content/task.js';
import { routeAPIHelper } from '@/router/utils.js';

import type { PublishAction } from '@repo/types';
import type { FastifyInstance } from 'fastify';
import type { TaskStore } from '@/store/tasks.js';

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
    async 'account.login'({ body }: HandlerInput<'account.login'>) {
      return { 'account.login': await loginAccount(store, body) };
    },
    async 'account.login.start'({ body }: HandlerInput<'account.login.start'>) {
      return { 'account.login.start': await startLoginSession(store, body) };
    },
    async 'account.login.status'({
      body,
    }: HandlerInput<'account.login.status'>) {
      return {
        'account.login.status': await getLoginSessionStatus(store, body),
      };
    },
    async 'account.login.respond'({
      body,
    }: HandlerInput<'account.login.respond'>) {
      return {
        'account.login.respond': await respondLoginSession(store, body),
      };
    },
    async 'account.login.cancel'({
      body,
    }: HandlerInput<'account.login.cancel'>) {
      return { 'account.login.cancel': await cancelLoginSession(store, body) };
    },
    async 'account.submit-code'({ body }: HandlerInput<'account.submit-code'>) {
      return { 'account.submit-code': await submitCode(store, body) };
    },
    async 'account.check'({ body }: HandlerInput<'account.check'>) {
      return { 'account.check': await checkAccount(store, body) };
    },
    async 'task.enqueue'({ body, now }: HandlerInput<'task.enqueue'>) {
      return { 'task.enqueue': await enqueueTask(store, body, now) };
    },
    async 'task.queue'() {
      return { 'task.queue': await taskQueue(store) };
    },
    async 'task.reorder'({ body }: HandlerInput<'task.reorder'>) {
      return { 'task.reorder': await moveTask(store, body) };
    },
    async 'task.list'({ body }: HandlerInput<'task.list'>) {
      return { 'task.list': await listTasks(store, body) };
    },
    async 'task.detail'({ body }: HandlerInput<'task.detail'>) {
      return { 'task.detail': await taskDetail(store, body) };
    },
    async 'task.remove'({ body }: HandlerInput<'task.remove'>) {
      return { 'task.remove': await removeTask(store, body) };
    },
    async 'task.retry'({ body, now }: HandlerInput<'task.retry'>) {
      return { 'task.retry': await retryTask(store, body, now) };
    },
    async 'export.accounts'() {
      return { 'export.accounts': await exportAccounts(store) };
    },
    async 'export.tasks'() {
      return { 'export.tasks': await exportTasks(store) };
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
