import { randomUUID } from 'node:crypto';

import { ApiError } from '@/configs/error.js';
import { optionalText, parseLimit, parseTaskStatus, requiredText } from '@/hooks/customer-content/params.js';

import type { TaskStore } from '@/store/tasks.js';
import type { PublishAction } from '@repo/types';

const LOGIN_REQUIRED = '需要重新登录';

type CreateBody = PublishAction['create']['req'];
type PublishBody = PublishAction['publish']['req'];
type ListBody = PublishAction['list']['req'];
type TaskId = { task_id?: string };

export async function createTask(store: TaskStore, body: CreateBody | undefined, now: Date) {
  const accountId = requiredText(body?.account_id);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  const taskId = randomUUID();
  await store.create({
    task_id: taskId,
    account_id: account.account_id,
    account_name: account.name,
    title: requiredText(body?.title),
    channel: account.channel,
    brand: account.brand,
    original_content: requiredText(body?.original_content),
    now,
  });
  return { task_id: taskId };
}

export async function publishTask(store: TaskStore, body: PublishBody | undefined, now: Date) {
  const taskId = requiredText(body?.task_id);
  const task = await store.get(taskId);
  if (!task) throw new ApiError('任务不存在');
  if (body?.submit != null && typeof body.submit !== 'boolean') {
    throw new ApiError('参数异常');
  }
  if (task.status === 'pending') throw new ApiError('任务已在队列中');
  if (task.status === 'running') throw new ApiError('任务正在执行');
  if (task.status === 'success') throw new ApiError('任务已发布');
  const account = await store.getAccount(task.account_id);
  if (account?.login_status === 'login_required') {
    await store.markTaskLoginRequired(taskId, LOGIN_REQUIRED, now);
    return { task_id: taskId, status: 'login_required' as const };
  }
  const queued = await store.enqueue(taskId, body?.submit === true, now);
  if (!queued) throw new ApiError('任务正在执行');
  return { task_id: taskId, status: 'pending' as const };
}

export async function taskQueue(store: TaskStore) {
  return store.queue();
}

export async function listTasks(store: TaskStore, body: ListBody | undefined) {
  const limit = parseLimit(body?.limit);
  const form = body?.form;
  if (form != null && typeof form !== 'object') throw new ApiError('参数异常');
  return store.list({
    status: parseTaskStatus(form?.status),
    account_id: optionalText(form?.account_id),
    channel: optionalText(form?.channel),
    brand: optionalText(form?.brand),
    title: optionalText(form?.title),
    current: limit.current,
    size: limit.size,
  });
}

export async function taskDetail(store: TaskStore, body: TaskId | undefined) {
  const taskId = requiredText(body?.task_id);
  const info = await store.get(taskId);
  if (!info) throw new ApiError('任务不存在');
  return { info };
}

export async function removeTask(store: TaskStore, body: TaskId | undefined) {
  const taskId = requiredText(body?.task_id);
  const info = await store.get(taskId);
  if (!info) throw new ApiError('任务不存在');
  if (info.status === 'running') throw new ApiError('任务正在执行');
  if (info.status === 'pending' || info.status === 'draft' || info.status === 'failed') {
    await store.cancel(taskId);
  }
  return 'ok' as const;
}
