import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  dshBin,
  dshHome,
  patchesDir,
  resultsDir,
  rootDir,
  runProfile,
  taskTimeoutMs,
  tasksDir,
} from '../config.js';
import type { TaskResult } from '../store/tasks.js';
import type { PublishTaskInfo } from '@repo/types';

export function taskFile(taskId: string) {
  return join(tasksDir, `${taskId}.md`);
}

export function resultFile(taskId: string) {
  return join(resultsDir, `${taskId}.json`);
}

const ENDPOINT_PATTERN = /^http:\/\/127\.0\.0\.1:\d+$/;

export function writeAttachPatch(taskId: string, endpoint: string) {
  if (!ENDPOINT_PATTERN.test(endpoint)) throw new Error('账号浏览器地址无效');
  mkdirSync(patchesDir, { recursive: true });
  const file = join(patchesDir, `${taskId}.cordis.yml`);
  writeFileSync(
    file,
    `# 本次任务只附着到该账号自己的浏览器。
- insert:
    - name: '@deepseek-ai/dsh-browser-use'
    - name: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp'
      config:
        mode: attach
        endpoint: ${endpoint}
`,
    'utf8',
  );
  return file;
}

export function writeTaskFile(task: PublishTaskInfo) {
  mkdirSync(tasksDir, { recursive: true });
  const submit = task.submit ? '可以发布' : '只保存草稿，不要点击发布';
  const body = `# 发布任务 ${task.task_id}

- 标题：${task.title}
- 渠道：${task.channel}
- 品牌：${task.brand}
- 账号：${task.account_name}
- 提交：${submit}
- 浏览器已经附着在这个账号上，不要切换账号，也不要登录其他账号。

正文：

${task.original_content}

完成后把结果写到 results/${task.task_id}.json，不要写到别的路径。JSON 只有这三个字段：

{"url":"","status":"success","error_message":""}

status 只能是 success 或 failed。只存草稿时 url 用空字符串。不要写入 Cookie、验证码或密码。遇到扫码或验证码时停下来，status 写 failed，error_message 说明需要人工处理。
`;
  writeFileSync(taskFile(task.task_id), body, 'utf8');
}

export function parseResultText(raw: string): TaskResult {
  const data = JSON.parse(raw) as {
    url?: unknown;
    status?: unknown;
    error_message?: unknown;
  };
  if (data.status !== 'success' && data.status !== 'failed') {
    throw new Error('结果状态无效');
  }
  return {
    status: data.status,
    url: typeof data.url === 'string' && data.url ? data.url : null,
    error_message:
      typeof data.error_message === 'string' && data.error_message
        ? data.error_message
        : null,
  };
}

export function readResultFile(taskId: string): TaskResult {
  return parseResultText(readFileSync(resultFile(taskId), 'utf8'));
}

function tail(text: string) {
  const trimmed = text.trim();
  if (trimmed.length <= 2000) return trimmed;
  return trimmed.slice(-2000);
}

export function runPublishTask(task: PublishTaskInfo, endpoint: string): Promise<TaskResult> {
  writeTaskFile(task);
  const patch = writeAttachPatch(task.task_id, endpoint);
  mkdirSync(resultsDir, { recursive: true });
  const prompt = `读取 tasks/${task.task_id}.md，在当前已经附着的账号浏览器里完成发布任务，并把结果 JSON 写到 results/${task.task_id}.json。`;

  return new Promise((resolve, reject) => {
    const child = spawn(
      dshBin,
      [
        runProfile,
        '--patch',
        patch,
        '--approval-policy',
        'never',
        '--permission-mode',
        'workspace-write',
        prompt,
      ],
      {
        cwd: rootDir,
        env: { ...process.env, DSH_HOME: dshHome },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout = tail(stdout + chunk);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr = tail(stderr + chunk);
    });

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, taskTimeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        resolve(readResultFile(task.task_id));
      } catch {
        const detail = tail([stderr, stdout].filter(Boolean).join('\n'));
        resolve({
          status: 'failed',
          url: null,
          error_message: detail || `Harness 退出码 ${code ?? 'unknown'}，没有写回结果`,
        });
      }
    });
  });
}
