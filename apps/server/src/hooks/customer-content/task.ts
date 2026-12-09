import { randomUUID } from 'node:crypto';
import { ApiError } from '@/configs/error.js';
import { prepareDocx } from '@/hooks/customer-content/docx.js';
import {
  optionalText,
  optionalTextOrNull,
  parseLimit,
  parseTaskStatus,
  requiredText,
  validateEnqueue,
} from '@/hooks/customer-content/params.js';
import { resolveUpload } from '@/hooks/customer-content/upload.js';
import { canonicalChannel } from '@/store/tasks.js';

import type { PublishAction } from '@repo/types';
import type { TaskStore } from '@/store/tasks.js';

type EnqueueBody = PublishAction['task.enqueue']['req'];
type ListBody = PublishAction['task.list']['req'];
type TaskId = { task_id?: string };

/** Strip only recognizable delivery metadata; retain the manuscript's real title. */
export function cleanPublicationTitle(raw: string) {
  return raw
    .trim()
    .replace(/[【\[(（]([^】\])）]*)[】\])）]/gu, (whole, inner: string) =>
      /内测|自撰|客户|交付|批次|日期|\b20\d{2}[-/.年]?\d{1,2}/u.test(inner)
        ? ''
        : whole,
    )
    .replace(
      /^\s*20\d{2}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?\s*[-—_：:]?\s*/u,
      '',
    )
    .replace(/\s+/gu, ' ')
    .replace(/^[\s\-—_：:|]+|[\s\-—_：:|]+$/gu, '')
    .trim();
}

export async function enqueueTask(
  store: TaskStore,
  body: EnqueueBody | undefined,
  now: Date,
) {
  if (!body || typeof body !== 'object') throw new ApiError('参数异常');
  validateEnqueue(body);

  // upload_id 优先：发布机的 DeepSeek 直接读原始文件
  const filePath = body.upload_id
    ? resolveUpload(body.upload_id as string)
    : null;

  const channel = canonicalChannel(requiredText(body.channel));
  const title = cleanPublicationTitle(body.title as string);
  if (!title) throw new ApiError('清理内部标记后标题为空');
  const taskId = body.request_id || randomUUID();
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(taskId))
    throw new ApiError('request_id 必须为 UUID');
  const existing = await store.get(taskId);
  if (existing) {
    if (
      existing.channel !== channel ||
      existing.title !== title ||
      existing.submit !== (body.submit === true)
    )
      throw new ApiError('入队请求标识已用于其他任务');
    return { task_id: taskId, status: existing.status };
  }
  const preparedDocx =
    filePath && filePath.toLowerCase().endsWith('.docx')
      ? await prepareDocx(filePath)
      : null;
  await store.enqueue({
    task_id: taskId,
    title,
    subtitle: optionalTextOrNull(body.subtitle),
    channel,
    brand: optionalText(body.brand) ?? '',
    content_html:
      preparedDocx?.content_html ??
      (filePath ? '' : ((body.content_html as string) ?? '').trim()),
    content_text:
      preparedDocx?.content_text ??
      (filePath ? filePath : (optionalTextOrNull(body.content_text) ?? '')),
    tags: Array.isArray(body.tags) ? (body.tags as string[]) : null,
    summary: optionalTextOrNull(body.summary),
    cover: optionalTextOrNull(body.cover),
    submit: body.submit === true,
    file_path: filePath,
    now,
  });
  const saved = await store.get(taskId);
  if (
    !saved ||
    saved.channel !== channel ||
    saved.title !== title ||
    saved.submit !== (body.submit === true)
  ) {
    throw new ApiError('入队请求标识已用于其他任务');
  }
  return { task_id: taskId, status: saved.status };
}

export async function taskQueue(store: TaskStore) {
  return store.queue();
}

export async function moveTask(
  store: TaskStore,
  body: PublishAction['task.reorder']['req'],
) {
  const taskId = requiredText(body?.task_id);
  if (!['up', 'down', 'top'].includes(body?.direction))
    throw new ApiError('队列调整方向无效');
  return store.movePending(taskId, body.direction, body.neighbor_id);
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

export async function retryTask(
  store: TaskStore,
  body: TaskId | undefined,
  now: Date,
) {
  const taskId = (body?.task_id ?? '').trim();
  if (!taskId) throw new ApiError('参数异常');
  const info = await store.get(taskId);
  if (!info) throw new ApiError('任务不存在');
  if (info.status === 'running') throw new ApiError('任务正在执行');
  if (info.status === 'reviewing') throw new ApiError('任务审核中，不能重试');
  if (info.status === 'success') throw new ApiError('任务已完成');
  if (info.status === 'pending')
    return { task_id: taskId, status: info.status };
  const status = await store.retryTask(taskId, now);
  if (!status) throw new ApiError('任务不存在');
  if (status === 'running') throw new ApiError('任务正在执行');
  if (status === 'reviewing') throw new ApiError('任务审核中，不能重试');
  if (status === 'success') throw new ApiError('任务已完成');
  return { task_id: taskId, status };
}

export async function removeTask(store: TaskStore, body: TaskId | undefined) {
  const taskId = (body?.task_id ?? '').trim();
  if (!taskId) throw new ApiError('参数异常');
  const info = await store.get(taskId);
  if (!info) throw new ApiError('任务不存在');
  if (info.status === 'running') throw new ApiError('任务正在执行');
  if (info.status === 'reviewing') throw new ApiError('任务审核中，不能删除');
  if (!(await store.remove(taskId)))
    throw new ApiError('任务已开始或已完成，不能取消，请刷新');
  return 'ok' as const;
}
