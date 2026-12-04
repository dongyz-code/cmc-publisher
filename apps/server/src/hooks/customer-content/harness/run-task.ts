import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  dshBin,
  dshHome,
  patchesDir,
  resultsDir,
  rootDir,
  tasksDir,
} from '@/configs/dirs.js';
import { runProfile, taskTimeoutMs } from '@/configs/static.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';
import type { TaskResult } from '@/store/tasks.js';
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
  const channel = getChannelPrompt(task.channel);

  const extra: string[] = [];
  if (task.subtitle) extra.push(`- 副标题（线上标题）：${task.subtitle}`);
  if (task.tags?.length) extra.push(`- 话题（正好 ${task.tags.length} 个）：${task.tags.join('、')}`);
  if (task.summary) extra.push(`- 摘要：${task.summary}`);
  if (task.cover) extra.push(`- 封面：${task.cover}`);

  const body = `# 发布任务 ${task.task_id}

- 标题：${task.title}
${extra.join('\n')}
- 渠道：${task.channel}
- 品牌：${task.brand || '（未指定，按渠道和正文内容判断）'}
- 账号：${task.account_name ?? ''}
- 提交：${submit}
- 浏览器已经附着在这个账号上，不要切换账号，也不要登录其他账号。
${!task.subtitle || !task.tags?.length || !task.summary || !task.cover ? '- 副标题、话题、摘要、封面未在任务里给出的字段，按渠道规则自行生成，不要停下来询问。' : ''}

渠道规则（按顺序做完，不要跳步）：

${channel.publish}

${task.file_path ? `原始文件：

读取 ${task.file_path}，从中提取正文内容（HTML 格式）用于发布。文件格式可能是 Word 或 PDF，请自行解析。` : `HTML 正文：

${task.content_html}

纯文本正文：

${task.content_text || '（未提供。从 HTML 正文提取纯文本，先把 HTML 实体反转义，去掉标签只留文字。）'}`}

完成后把结果写到 results/${task.task_id}.json，不要写到别的路径。JSON 只有这四个字段：

{"url":"","status":"success","error_message":"","remaining_quota":null}

status 只能是 success 或 failed。只存草稿时 url 用空字符串。remaining_quota 是编辑器上显示的剩余篇数（数字），看不到就写 null。不要写入 Cookie、验证码或密码。遇到登录页、扫码或验证码时停下来，不要发布，status 写 failed，error_message 写「需要重新登录」。
`;
  writeFileSync(taskFile(task.task_id), body, 'utf8');
}

export function parseResultText(raw: string): TaskResult {
  const data = JSON.parse(raw) as {
    url?: unknown;
    status?: unknown;
    error_message?: unknown;
    remaining_quota?: unknown;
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
    remaining_quota:
      typeof data.remaining_quota === 'number' &&
      Number.isFinite(data.remaining_quota) &&
      data.remaining_quota >= 0
        ? data.remaining_quota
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

export function spawnHarness(
  patchId: string,
  endpoint: string,
  prompt: string,
  extraEnv: Record<string, string> = {},
) {
  const patch = writeAttachPatch(patchId, endpoint);
  return new Promise<{ code: number | null; detail: string }>((resolve, reject) => {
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
        env: { ...process.env, DSH_HOME: dshHome, ...extraEnv },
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
      resolve({
        code,
        detail: tail([stderr, stdout].filter(Boolean).join('\n')),
      });
    });
  });
}

export function runPublishTask(task: PublishTaskInfo, endpoint: string): Promise<TaskResult> {
  writeTaskFile(task);
  mkdirSync(resultsDir, { recursive: true });
  const prompt = `读取 tasks/${task.task_id}.md，在当前已经附着的账号浏览器里完成发布任务，并把结果 JSON 写到 results/${task.task_id}.json。`;

  return spawnHarness(task.task_id, endpoint, prompt).then(({ code, detail }) => {
    try {
      return readResultFile(task.task_id);
    } catch {
      return {
        status: 'failed' as const,
        url: null,
        error_message: detail || `Harness 退出码 ${code ?? 'unknown'}，没有写回结果`,
        remaining_quota: null,
      };
    }
  });
}
