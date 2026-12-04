import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ApiError } from '@/configs/error.js';
import { resultsDir, tasksDir } from '@/configs/dirs.js';
import { browserAlive } from '@/hooks/customer-content/harness/browser-account.js';
import { spawnHarness } from '@/hooks/customer-content/harness/run-task.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';
import { requiredText } from '@/hooks/customer-content/params.js';

import type { LoginCheckResult } from '@/store/tasks.js';
import type { TaskStore } from '@/store/tasks.js';
import type { PublishAccount } from '@repo/types';

function loginFile(accountId: string) {
  return join(tasksDir, `login-${accountId}.md`);
}

function loginResultFile(accountId: string) {
  return join(resultsDir, `login-${accountId}.json`);
}

export function parseLoginText(raw: string): LoginCheckResult {
  const data = JSON.parse(raw) as {
    login_status?: unknown;
    error_message?: unknown;
  };
  if (data.login_status !== 'ready' && data.login_status !== 'login_required') {
    throw new Error('登录态无效');
  }
  return {
    login_status: data.login_status,
    login_block: null,
    error_message:
      typeof data.error_message === 'string' && data.error_message
        ? data.error_message
        : null,
  };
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

/** 发布前确认登录态。看不清就当作未登录，不能接着发。 */
export function runLoginCheck(account: PublishAccount, endpoint: string): Promise<LoginCheckResult> {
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
        login_block: null,
        error_message: detail || `Harness 退出码 ${code ?? 'unknown'}，没有确认登录态`,
      };
    }
  });
}

/** 附着到该账号浏览器看一次。不输入密码，不发布。 */
export async function checkAccount(store: TaskStore, body: { account_id?: string } | undefined) {
  const accountId = requiredText(body?.account_id);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  const runtime = await store.getAccountRuntime(accountId);
  if (!runtime?.endpoint || !browserAlive(runtime.browser_pid)) {
    throw new ApiError('账号浏览器未打开');
  }
  const check = await runLoginCheck(account, runtime.endpoint);
  await store.applyLoginCheck(accountId, check);
  return {
    login_status: check.login_status,
    login_block: check.login_block,
    error_message: check.error_message,
  };
}
