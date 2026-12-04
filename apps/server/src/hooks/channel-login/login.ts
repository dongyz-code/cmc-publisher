import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ApiError } from '@/configs/error.js';
import { DIRS } from '@/configs/dirs.js';
import { resultsDir, tasksDir } from '@/configs/dirs.js';
import { browserAlive } from '@/hooks/customer-content/harness/browser-account.js';
import {
  allocateDebugPort,
  openAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import { spawnHarness } from '@/hooks/customer-content/harness/run-task.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';

import type { LoginCheckResult } from '@/store/tasks.js';
import type { TaskStore } from '@/store/tasks.js';
import type { LoginBlock } from '@repo/types';

function loginActionFile(accountId: string) {
  return join(tasksDir, `login-action-${accountId}.md`);
}

function loginActionResultFile(accountId: string) {
  return join(resultsDir, `login-action-${accountId}.json`);
}

function qrImagePath(accountId: string) {
  return join(DIRS.TEMP, `qr-${accountId}.png`);
}

export function parseLoginActionResult(raw: string): LoginCheckResult {
  const data = JSON.parse(raw) as {
    login_status?: unknown;
    login_block?: unknown;
    error_message?: unknown;
  };
  if (data.login_status !== 'ready' && data.login_status !== 'login_required') {
    throw new Error('登录结果状态无效');
  }
  const knownBlocks = new Set<LoginBlock>(['password', 'sms', 'qr', 'captcha']);
  const block =
    typeof data.login_block === 'string' && knownBlocks.has(data.login_block as LoginBlock)
      ? (data.login_block as LoginBlock)
      : null;
  return {
    login_status: data.login_status,
    login_block: data.login_status === 'ready' ? null : block,
    error_message:
      typeof data.error_message === 'string' && data.error_message
        ? data.error_message
        : null,
  };
}

function qrImageBase64(accountId: string): string | null {
  const p = qrImagePath(accountId);
  try {
    if (existsSync(p)) {
      return readFileSync(p).toString('base64');
    }
  } catch {
    // ignore
  }
  return null;
}

function writeLoginActionFile(opts: {
  accountId: string;
  name: string;
  channel: string;
  loginUrl: string;
}) {
  mkdirSync(tasksDir, { recursive: true });
  const prompt = getChannelPrompt(opts.channel);
  const url = opts.loginUrl || prompt.loginUrl;
  const urlLine = url
    ? `- 登录页地址：${url}（如果浏览器不在这个页面也不在后台，导航到这个地址）。`
    : `- 没有配置登录页地址。如果浏览器不在后台，停止，login_block 写 password，error_message 写「未配置登录地址，需人工处理」。`;

  writeFileSync(
    loginActionFile(opts.accountId),
    `# 登录 ${opts.name}（${opts.channel}）

- 浏览器已附着在这个账号上。
- 账号和密码已通过环境变量传入。用 shell 命令读取：CRED_LOGIN_NAME=$CRED_LOGIN_NAME，CRED_PASSWORD=$CRED_PASSWORD。不要把这两个值写进结果文件。
${urlLine}

登录判断步骤：

1. 如果已经在这个账号的后台，什么都不做。login_status 写 ready，login_block 写 null。
2. 如果看到登录表单（账号/密码框），用环境变量里的值填入并提交。提交后继续看结果。
3. 如果出现短信或邮箱验证码输入框，停止。login_status 写 login_required，login_block 写 sms，error_message 写「需要短信或邮箱验证码」。
4. 如果出现二维码，把二维码截图保存到 static/temp/qr-${opts.accountId}.png，然后停止。login_status 写 login_required，login_block 写 qr，error_message 写「需要扫描二维码」。
5. 如果出现图片验证码、滑块或点选，停止。login_status 写 login_required，login_block 写 captcha，error_message 写「需要处理图形验证码」。
6. 如果账号密码提交后仍停在登录页（凭证被拒），停止。login_status 写 login_required，login_block 写 password，error_message 写「账号或密码不正确」。
7. 成功进入后台。login_status 写 ready，login_block 写 null。

${prompt.login}

把结果写到 results/login-action-${opts.accountId}.json，不要写到别的路径。JSON 格式：

{"login_status":"ready","login_block":null,"error_message":""}

login_status 只能是 ready 或 login_required。login_block 只能是 password、sms、qr、captcha 或 null。不要写入账号密码、Cookie 或验证码。
`,
    'utf8',
  );
}

function writeSubmitCodeFile(opts: {
  accountId: string;
  name: string;
  channel: string;
}) {
  mkdirSync(tasksDir, { recursive: true });
  const prompt = getChannelPrompt(opts.channel);
  writeFileSync(
    loginActionFile(opts.accountId),
    `# 填写验证码 ${opts.name}（${opts.channel}）

- 浏览器已附着在这个账号上。
- 验证码已通过环境变量传入。用 shell 命令读取：CRED_CODE=$CRED_CODE。不要把验证码写进结果文件。

步骤：

1. 找到短信或邮箱验证码输入框，把环境变量 CRED_CODE 的值填入并提交。
2. 提交后，如果进入后台：login_status 写 ready，login_block 写 null。
3. 如果仍停在验证码框或提示验证码错误：login_status 写 login_required，login_block 写 sms，error_message 写「验证码无效或已过期」。
4. 如果出现新的验证码类型（图片验证码等）：login_status 写 login_required，login_block 写 captcha，error_message 写「需要处理图形验证码」。

${prompt.login}

把结果写到 results/login-action-${opts.accountId}.json，格式：

{"login_status":"ready","login_block":null,"error_message":""}
`,
    'utf8',
  );
}

/** account.login：打开或附着浏览器，代填凭证，完成后探活并写回状态。 */
export async function loginAccount(
  store: TaskStore,
  body: { account_id?: unknown },
) {
  const accountId = typeof body.account_id === 'string' ? body.account_id.trim() : '';
  if (!accountId) throw new ApiError('参数异常');

  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');

  const runtime = await store.getAccountRuntime(accountId);
  let endpoint = runtime?.endpoint ?? null;

  // 确保浏览器在线
  if (!endpoint || !browserAlive(runtime?.browser_pid ?? null)) {
    const debugPort =
      runtime?.debug_port ?? (await allocateDebugPort(await store.usedDebugPorts()));
    try {
      const opened = await openAccountBrowser({
        accountId,
        headless: account.headless,
        debugPort,
      });
      await store.markBrowserOpen(accountId, opened);
      endpoint = opened.endpoint;
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : '浏览器没有启动');
    }
  }

  const creds = await store.getAccountCredentials(accountId);

  writeLoginActionFile({
    accountId,
    name: account.name,
    channel: account.channel,
    loginUrl: creds?.login_url ?? '',
  });
  mkdirSync(resultsDir, { recursive: true });

  const id = `login-action-${accountId}`;
  const prompt = `读取 tasks/${id}.md，在当前已经附着的账号浏览器里完成登录操作，并把结果 JSON 写到 results/${id}.json。`;
  const extraEnv: Record<string, string> = {
    CRED_LOGIN_NAME: creds?.login_name ?? '',
    CRED_PASSWORD: creds?.password ?? '',
  };

  await spawnHarness(id, endpoint, prompt, extraEnv);

  let check: LoginCheckResult;
  try {
    check = parseLoginActionResult(
      readFileSync(loginActionResultFile(accountId), 'utf8'),
    );
  } catch {
    check = {
      login_status: 'login_required',
      login_block: 'password',
      error_message: 'Harness 未写回登录结果',
    };
  }

  await store.applyLoginCheck(accountId, check);

  const qr_image = check.login_block === 'qr' ? qrImageBase64(accountId) : null;

  return {
    login_status: check.login_status as Exclude<typeof check.login_status, 'unknown'>,
    login_block: check.login_block,
    error_message: check.error_message,
    qr_image,
  };
}

/** account.submit-code：把调用方交来的验证码填进浏览器，完成后探活。 */
export async function submitCode(
  store: TaskStore,
  body: { account_id?: unknown; code?: unknown },
) {
  const accountId = typeof body.account_id === 'string' ? body.account_id.trim() : '';
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!accountId) throw new ApiError('参数异常');
  if (!code) throw new ApiError('验证码不能为空');

  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');

  const runtime = await store.getAccountRuntime(accountId);
  if (!runtime?.endpoint || !browserAlive(runtime.browser_pid ?? null)) {
    throw new ApiError('账号浏览器未打开，请先调用 account.open 或 account.login');
  }

  writeSubmitCodeFile({
    accountId,
    name: account.name,
    channel: account.channel,
  });
  mkdirSync(resultsDir, { recursive: true });

  const id = `login-action-${accountId}`;
  const prompt = `读取 tasks/${id}.md，在当前已经附着的账号浏览器里填写验证码，并把结果 JSON 写到 results/${id}.json。`;

  await spawnHarness(id, runtime.endpoint, prompt, { CRED_CODE: code });

  let check: LoginCheckResult;
  try {
    check = parseLoginActionResult(
      readFileSync(loginActionResultFile(accountId), 'utf8'),
    );
  } catch {
    check = {
      login_status: 'login_required',
      login_block: 'sms',
      error_message: 'Harness 未写回登录结果',
    };
  }

  await store.applyLoginCheck(accountId, check);

  return {
    login_status: check.login_status as Exclude<typeof check.login_status, 'unknown'>,
    login_block: check.login_block,
    error_message: check.error_message,
  };
}
