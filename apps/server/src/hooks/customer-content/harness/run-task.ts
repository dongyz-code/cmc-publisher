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
import type { LoginCheck, TaskResult } from '@/store/tasks.js';
import type { PublishAccount, PublishTaskInfo } from '@repo/types';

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
  const body = `# 发布任务 ${task.task_id}

- 标题：${task.title}
- 渠道：${task.channel}
- 品牌：${task.brand}
- 账号：${task.account_name}
- 提交：${submit}
- 浏览器已经附着在这个账号上，不要切换账号，也不要登录其他账号。

渠道规则（按顺序做完，不要跳步）：

${channel.publish}

正文：

${task.original_content}

完成后把结果写到 results/${task.task_id}.json，不要写到别的路径。JSON 只有这三个字段：

{"url":"","status":"success","error_message":""}

status 只能是 success 或 failed。只存草稿时 url 用空字符串。不要写入 Cookie、验证码或密码。遇到登录页、扫码或验证码时停下来，不要发布，status 写 failed，error_message 写「需要重新登录」。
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

export function parseLoginText(raw: string): LoginCheck {
  const data = JSON.parse(raw) as {
    login_status?: unknown;
    error_message?: unknown;
  };
  if (data.login_status !== 'ready' && data.login_status !== 'login_required') {
    throw new Error('登录态无效');
  }
  return {
    login_status: data.login_status,
    error_message:
      typeof data.error_message === 'string' && data.error_message
        ? data.error_message
        : null,
  };
}

function loginFile(accountId: string) {
  return join(tasksDir, `login-${accountId}.md`);
}

function loginResultFile(accountId: string) {
  return join(resultsDir, `login-${accountId}.json`);
}

function writeLoginFile(account: PublishAccount) {
  mkdirSync(tasksDir, { recursive: true });
  const channel = getChannelPrompt(account.channel);
  writeFileSync(
    loginFile(account.account_id),
    `# 登录检查 ${account.account_id}

- 渠道：${account.channel}
- 品牌：${account.brand}
- 账号：${account.name}
- 只看当前已经附着的浏览器，不要登录，不要输入密码或验证码，不要切换账号，不要发布。
- 看到登录页、二维码或短信验证，就是未登录。
- 看到这个账号已登录的后台，才是已登录。
${channel.login}

把结果写到 results/login-${account.account_id}.json，不要写到别的路径。JSON 只有这两个字段：

{"login_status":"ready","error_message":""}

login_status 只能是 ready 或 login_required。未登录时 error_message 写「需要重新登录」。不要写入 Cookie、验证码或密码。
`,
    'utf8',
  );
}

function tail(text: string) {
  const trimmed = text.trim();
  if (trimmed.length <= 2000) return trimmed;
  return trimmed.slice(-2000);
}

function spawnHarness(patchId: string, endpoint: string, prompt: string) {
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
      };
    }
  });
}

/** 发布前确认登录态。看不清就当作未登录，不能接着发。 */
export function runLoginCheck(account: PublishAccount, endpoint: string): Promise<LoginCheck> {
  writeLoginFile(account);
  mkdirSync(resultsDir, { recursive: true });
  const id = `login-${account.account_id}`;
  const prompt = `读取 tasks/${id}.md，在当前已经附着的账号浏览器里只检查登录态，并把结果 JSON 写到 results/${id}.json。`;

  return spawnHarness(id, endpoint, prompt).then(({ code, detail }) => {
    try {
      return parseLoginText(readFileSync(loginResultFile(account.account_id), 'utf8'));
    } catch {
      return {
        login_status: 'login_required' as const,
        error_message: detail || `Harness 退出码 ${code ?? 'unknown'}，没有确认登录态`,
      };
    }
  });
}
