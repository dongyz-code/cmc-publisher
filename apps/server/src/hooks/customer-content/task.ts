import { randomUUID } from 'node:crypto';

import { ApiError } from '@/configs/error.js';
import { resolveUpload } from '@/hooks/customer-content/upload.js';
import {
  optionalText,
  optionalTextOrNull,
  parseLimit,
  parseTaskStatus,
  validateEnqueue,
} from '@/hooks/customer-content/params.js';

import type { TaskStore } from '@/store/tasks.js';
import type { PublishAction } from '@repo/types';

type EnqueueBody = PublishAction['task.enqueue']['req'];
type ListBody = PublishAction['task.list']['req'];
type TaskId = { task_id?: string };

export async function enqueueTask(
  store: TaskStore,
  body: EnqueueBody | undefined,
  now: Date,
) {
  if (!body || typeof body !== 'object') throw new ApiError('参数异常');
  validateEnqueue(body);

  // upload_id 优先：发布机的 DeepSeek 直接读原始文件
  const filePath = body.upload_id ? resolveUpload(body.upload_id as string) : null;

  const taskId = randomUUID();
  await store.enqueue({
    task_id: taskId,
    title: (body.title as string).trim(),
    subtitle: optionalTextOrNull(body.subtitle),
    channel: (body.channel as string).trim(),
    brand: optionalText(body.brand) ?? '',
    content_html: filePath ? '' : (body.content_html as string ?? '').trim(),
    content_text: filePath ? filePath : (optionalTextOrNull(body.content_text) ?? ''),
    tags: Array.isArray(body.tags) ? (body.tags as string[]) : null,
    summary: optionalTextOrNull(body.summary),
    cover: optionalTextOrNull(body.cover),
    submit: body.submit === true,
    file_path: filePath,
    now,
  });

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
  const taskId = (body?.task_id ?? '').trim();
  if (!taskId) throw new ApiError('参数异常');
  const info = await store.get(taskId);
  if (!info) throw new ApiError('任务不存在');
  return { info };
}

export async function removeTask(store: TaskStore, body: TaskId | undefined) {
  const taskId = (body?.task_id ?? '').trim();
  if (!taskId) throw new ApiError('参数异常');
  const info = await store.get(taskId);
  if (!info) throw new ApiError('任务不存在');
  if (info.status === 'running') throw new ApiError('任务正在执行');
  await store.remove(taskId);
  return 'ok' as const;
}
