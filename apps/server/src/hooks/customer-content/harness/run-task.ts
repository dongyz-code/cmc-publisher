import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { ApiError } from '@/configs/error.js';
import { DIRS } from '@/configs/dirs.js';
import {
  dshBin,
  dshHome,
  patchesDir,
  resultsDir,
  rootDir,
  tasksDir,
} from '@/configs/dirs.js';
import { createRequire } from 'node:module';
import { harnessEnv, harnessModelPatch } from '@/configs/harness.js';
import { runProfile, taskTimeoutMs } from '@/configs/static.js';
import { buildPublishTaskPrompt } from '@/hooks/customer-content/channels/prompt.js';
import { loginFailure } from '@/hooks/channel-login/failure.js';

import type { PublishTaskInfo } from '@repo/types';
import type { TaskResult } from '@/store/tasks.js';

export function taskFile(taskId: string) {
  return join(tasksDir, `${taskId}.md`);
}

export function resultFile(taskId: string) {
  return join(resultsDir, `${taskId}.json`);
}

const ENDPOINT_PATTERN = /^http:\/\/127\.0\.0\.1:\d+$/;

export function playwrightCliPath(profileDir: string) {
  try {
    const resolved = createRequire(join(profileDir, 'package.json')).resolve(
      '@playwright/mcp/package.json',
    );
    const cli = join(dirname(resolved), 'cli.js');
    accessSync(cli, constants.R_OK);
    return cli;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!['MODULE_NOT_FOUND', 'ENOENT', 'EACCES'].includes(code ?? '')) {
      throw error;
    }
    throw new ApiError('Harness 登录依赖未就绪，请在仓库根目录执行 pnpm harness:init 后重试');
  }
}

export function writeAttachPatch(
  taskId: string,
  endpoint: string,
  provider?: { name: string; config: Record<string, unknown> },
) {
  if (!ENDPOINT_PATTERN.test(endpoint)) throw new Error('账号浏览器地址无效');
  mkdirSync(patchesDir, { recursive: true });
  const file = join(patchesDir, `${taskId}.cordis.yml`);
  writeFileSync(
    file,
    JSON.stringify(
      [
        ...harnessModelPatch(),
        {
          insert: [
            { name: '@deepseek-ai/dsh-browser-use' },
            provider ?? {
              name: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp',
              config: { mode: 'attach', endpoint, toolCallTimeoutMs: 30_000 },
            },
          ],
        },
      ],
      null,
      2,
    ),
    'utf8',
  );
  return file;
}

export function writeTaskFile(task: PublishTaskInfo) {
  mkdirSync(tasksDir, { recursive: true });
  writeFileSync(taskFile(task.task_id), buildPublishTaskPrompt(task), 'utf8');
}

export function parseResultText(raw: string): TaskResult {
  const data = JSON.parse(raw) as {
    url?: unknown;
    status?: unknown;
    error_message?: unknown;
    remaining_quota?: unknown;
  };
  const keys = Object.keys(data).sort();
  if (keys.join(',') !== 'error_message,remaining_quota,status,url') {
    throw new Error('结果字段无效');
  }
  if (data.status !== 'success' && data.status !== 'failed') {
    throw new Error('结果状态无效');
  }
  if (
    (data.url !== null && typeof data.url !== 'string') ||
    (data.error_message !== null && typeof data.error_message !== 'string') ||
    (data.remaining_quota !== null &&
      (typeof data.remaining_quota !== 'number' ||
        !Number.isInteger(data.remaining_quota) ||
        data.remaining_quota < 0))
  ) {
    throw new Error('结果字段类型无效');
  }
  if (
    data.status === 'success' &&
    (data.error_message !== null || data.url === null)
  ) {
    throw new Error('成功结果必须提供 url 并将 error_message 设为 null');
  }
  if (
    data.status === 'failed' &&
    (data.url !== null ||
      typeof data.error_message !== 'string' ||
      !data.error_message.trim())
  ) {
    throw new Error('失败结果必须将 url 设为 null 并说明原因');
  }
  return {
    status: data.status,
    url: data.url,
    error_message: data.error_message,
    remaining_quota: data.remaining_quota,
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

export type LoginHarnessRequest = {
  action:
    | 'observe'
    | 'check'
    | 'start'
    | 'respond_password'
    | 'request_sms'
    | 'respond_code'
    | 'select_account';
  account_id: string;
  channel: string;
  account_name: string;
  login_url: string;
  auth_hosts: string[];
  expected_identity: string | null;
  login_steps: string;
  login_check: string;
  input?: string;
  login_name?: string;
  account_options?: string[];
  saved_login_name?: string | null;
  saved_password?: string | null;
};

export type LoginHarnessResult = {
  action_result: 'not_applicable' | 'completed' | 'not_performed';
  login_status: 'ready' | 'login_required';
  login_block: 'password' | 'sms' | 'qr' | 'captcha' | null;
  error_message: string | null;
  account_identity: string | null;
  account_options: string[];
  qr_image_file: string | null;
  next_action:
    | 'none'
    | 'provide_password'
    | 'provide_phone'
    | 'provide_code'
    | 'scan_qr'
    | 'confirm_on_phone'
    | 'select_account'
    | 'unsupported_challenge';
};

export type LoginHarnessResponse = LoginHarnessResult & {
  qr_image: string | null;
};

export function parseLoginHarnessResult(raw: string): LoginHarnessResult {
  const match = raw.match(/\{[\s\S]*\}/u);
  if (!match) throw new Error('Harness 没有返回 JSON 登录结果');
  const data = JSON.parse(match[0]) as Record<string, unknown>;
  const expectedKeys = [
    'action_result',
    'account_identity',
    'account_options',
    'error_message',
    'login_block',
    'login_status',
    'next_action',
    'qr_image_file',
  ].sort();
  if (Object.keys(data).sort().join(',') !== expectedKeys.join(',')) {
    throw new Error('Harness 登录结果字段无效');
  }
  if (data.login_status !== 'ready' && data.login_status !== 'login_required') {
    throw new Error('Harness 登录状态无效');
  }
  if (!['not_applicable', 'completed', 'not_performed'].includes(String(data.action_result))) {
    throw new Error('Harness 登录动作结果无效');
  }
  if (
    data.login_block !== null &&
    !['password', 'sms', 'qr', 'captcha'].includes(String(data.login_block))
  ) {
    throw new Error('Harness 登录验证步骤无效');
  }
  if (
    data.account_identity !== null &&
    typeof data.account_identity !== 'string'
  ) {
    throw new Error('Harness 平台账号身份无效');
  }
  if (
    data.error_message !== null &&
    typeof data.error_message !== 'string'
  ) {
    throw new Error('Harness 登录错误说明无效');
  }
  if (
    !Array.isArray(data.account_options) ||
    data.account_options.some((item) => typeof item !== 'string')
  ) {
    throw new Error('Harness 平台账号选项无效');
  }
  if (data.qr_image_file !== null && typeof data.qr_image_file !== 'string') {
    throw new Error('Harness 登录二维码文件名无效');
  }
  if (
    ![
      'none',
      'provide_password',
      'provide_phone',
      'provide_code',
      'scan_qr',
      'confirm_on_phone',
      'select_account',
      'unsupported_challenge',
    ].includes(String(data.next_action))
  ) {
    throw new Error('Harness 下一步动作无效');
  }
  if (data.login_status === 'ready') {
    if (
      data.login_block !== null ||
      data.error_message !== null ||
      typeof data.account_identity !== 'string' ||
      !data.account_identity.trim() ||
      data.next_action !== 'none'
    ) {
      throw new Error('Harness ready 结果缺少已核对的平台身份');
    }
  } else if (
    typeof data.error_message !== 'string' ||
    !data.error_message.trim() ||
    data.next_action === 'none'
  ) {
    throw new Error('Harness login_required 结果必须说明具体状态和下一步');
  }
  return data as LoginHarnessResult;
}

export function buildLoginHarnessPrompt(request: LoginHarnessRequest) {
  const actionInstructions: Record<LoginHarnessRequest['action'], string> = {
    observe: '只读取当前标签页 snapshot 和 URL；不要导航、点击、刷新、输入或提交。',
    check: '读取当前标签页。如果当前是空白页或无关站点，导航到 login_url 并等待页面稳定；如果已在指定渠道登录页、认证域或管理后台则保留当前页面。完成后只观察，不点击、不输入、不提交、不发送验证码。',
    start: '先读取当前标签页。若已在指定渠道后台或认证域就留在当前页；若为空白页或无关站点，导航到 login_url 并等待页面稳定。然后按渠道登录步骤判断当前阶段。只有确实存在账号密码表单且提供了 saved_login_name 和 saved_password 时才自动填写并提交一次；否则返回 provide_password。若出现短信登录表单，无论是否保存手机号都不要发送验证码，返回 provide_phone 由用户确认手机号后再请求。遇到二维码时保留页面并返回 scan_qr。',
    respond_password: '只在当前页面存在明确的账号密码表单时，使用本次 input 作为密码和 login_name 作为登录名填写并提交一次。随后重新 snapshot 判断结果；绝不重试凭证。',
    request_sms: '使用 login_name 中用户本次提交的手机号，只在当前页面明确显示短信验证码登录、没有滑块/图形验证码且页面手机号与 login_name 一致或可明确填入时填写并点击一次发送验证码。随后 snapshot 确认短信已发送再返回 provide_code；若条件不满足，不点击并返回具体下一步。不要重复请求。',
    respond_code: '只在当前页面存在明确的短信验证码表单时，使用本次 input 填写并提交一次。随后重新 snapshot 判断结果；绝不重试验证码。',
    select_account: '只从页面当前可见选项中选择与 input 完全一致的账号，然后重新 snapshot 核对身份。',
  };

  return `你是渠道登录流程执行者，当前 Harness 浏览器已附着到指定账号的唯一会话。页面观察和所有页面交互必须使用 browser-use 工具；禁止 shell、直接浏览器协议、页面脚本、DOM 操作或自行编写浏览器控制脚本。不得读取 Cookie、localStorage、浏览器配置文件或环境变量。\n\n本次请求（敏感值已替换为占位符，不要尝试还原或输出）：\n${JSON.stringify(request)}\n\n本平台登录步骤：\n${request.login_steps}\n\n本平台登录状态判断：\n${request.login_check}\n\n执行本次动作：\n${actionInstructions[request.action]}\n\n必须按以下顺序执行：先 browser_snapshot 读取当前标签页和完整地址；执行本次动作允许的步骤；每次导航、点击、填表或提交后等待页面稳定，再调用 browser_snapshot 读取真实结果。不要根据 URL 单独判定成功。不得操作其他标签页，不得切换账号。滑动验证码暂不支持，发现滑块、图形验证、身份不明或页面与规则不符时停止，返回 unsupported_challenge 并写清楚页面提示。\n\n敏感输入规则：input、login_name、saved_login_name、saved_password 只可作为 browser_type/browser_fill_form 的精确秘密占位符使用，例如 SECRET_LOGIN_1；绝不把真实值放入命令、代码、结果、日志或解释。只可在当前动作明确允许时使用对应字段。\n\n动作结果必须如实填写：observe/check 填 not_applicable；任何其他动作，只有你实际完成页面动作并在之后的 browser_snapshot 观察到新状态，才能填 completed。未能安全执行或页面未确认动作时填 not_performed，并说明真实原因。\n\n成功判定：只有目标渠道管理后台实际可用，页面可见平台身份，且身份符合 expected_identity（如已设置）时才返回 ready。ready 必须包含页面上实际观察到的 account_identity。短信、二维码已扫描但待手机确认、账号选择、注册/绑定/入驻均不是 ready。二维码需要 browser_take_screenshot 保存为 qr.png，成功时 qr_image_file 写 "qr.png"；非二维码写 null。\n\n结果必须调用 report_login_result 工具回传一次，工具成功后立即结束；最终回复只重复该 JSON。不得只说准备做什么。每次动作最多一次；点击或提交超时后只做一次 snapshot，不再次点击，不重新发送短信、不重交凭证。最多 6 次浏览器工具调用；无法确认时立即回传 unsupported_challenge 和真实原因。\n\n结果格式：\n{"action_result":"not_applicable","login_status":"login_required","login_block":null,"error_message":"具体页面提示和下一步","account_identity":null,"account_options":[],"qr_image_file":null,"next_action":"unsupported_challenge"}\n字段约束：action_result 只能是 not_applicable/completed/not_performed；login_status 只能是 ready/login_required；login_block 只能是 password/sms/qr/captcha/null；next_action 只能是 none/provide_password/provide_phone/provide_code/scan_qr/confirm_on_phone/select_account/unsupported_challenge；account_options 只能列当前页面实际可见选项。ready 时 login_block 和 error_message 为 null、account_identity 为非空真实身份、next_action 为 none。login_required 必须给出具体 error_message 且 next_action 不能为 none。`;
}

export async function runLoginHarness(
  endpoint: string,
  request: LoginHarnessRequest,
) {
  const id = `login-${request.account_id}-${randomUUID()}`;
  let workspace: string | undefined;
  try {
    mkdirSync(DIRS.TEMP, { recursive: true });
    workspace = mkdtempSync(join(DIRS.TEMP, `${id}-`));
    const secretValues: Record<string, string> = {};
    let secretIndex = 0;
    const redactInput = (value: string | undefined) => {
      if (!value) return value;
      const placeholder = `SECRET_LOGIN_${++secretIndex}`;
      secretValues[placeholder] = value;
      return placeholder;
    };
    const safeRequest = {
      ...request,
      input: redactInput(request.input),
      login_name: redactInput(request.login_name),
      saved_login_name: redactInput(request.saved_login_name ?? undefined),
      saved_password: redactInput(request.saved_password ?? undefined),
    };
    let secretFile: string | undefined;
    if (Object.keys(secretValues).length) {
      secretFile = join(workspace, 'secrets.env');
      writeFileSync(
        secretFile,
        Object.entries(secretValues)
          .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
          .join('\n'),
        { encoding: 'utf8', mode: 0o600 },
      );
    }
    const prompt = buildLoginHarnessPrompt(safeRequest);
    const result = await spawnHarness(
      id,
      endpoint,
      prompt,
      {
        timeoutMs: 120_000,
        isolated: true,
        provider: {
          name: '@repo/dsh-playwright-secrets',
          config: {
            mode: 'attach',
            endpoint,
            playwrightCli: playwrightCliPath(join(rootDir, '.dsh/profiles/publisher-run')),
            ...(secretFile ? { secretsFile: secretFile } : {}),
            outputDir: workspace,
            toolCallTimeoutMs: 30_000,
          },
        },
        workspace,
        secrets: Object.values(secretValues),
      },
    );
    if (result.code !== 0) {
      throw new Error(result.detail || `Harness 退出码 ${result.code ?? 'unknown'}`);
    }
    if (!result.loginResult) {
      throw new Error(result.detail || 'Harness 未调用 report_login_result 回传登录结果；本次状态未确认，未自动重试登录动作');
    }
    const parsed = result.loginResult;
    let qrImage: string | null = null;
    if (parsed.qr_image_file === 'qr.png') {
      try {
        qrImage = readFileSync(join(workspace, 'qr.png')).toString('base64');
      } catch {
        qrImage = null;
      }
    }
    return { ...parsed, qr_image: qrImage };
  } catch (error) {
    throw loginFailure(error, [request.input, request.login_name, request.saved_login_name, request.saved_password]);
  } finally {
    if (workspace) rmSync(workspace, { recursive: true, force: true });
  }
}

export function spawnHarness(
  patchId: string,
  endpoint: string,
  prompt: string,
  options: {
    timeoutMs?: number;
    isolated?: boolean;
    provider?: { name: string; config: Record<string, unknown> };
    workspace?: string;
    secrets?: string[];
  } = {},
) {
  const env = harnessEnv();
  mkdirSync(DIRS.TEMP, { recursive: true });
  const isolatedHome = options.isolated
    ? mkdtempSync(join(DIRS.TEMP, 'dsh-login-home-'))
    : null;
  const workspace = options.workspace ?? rootDir;
  if (isolatedHome) {
    symlinkSync(join(dshHome, 'profiles'), join(isolatedHome, 'profiles'), 'dir');
    mkdirSync(join(isolatedHome, 'sessions'), { recursive: true });
  }
  const patch = writeAttachPatch(patchId, endpoint, options.provider);
  const cleanup = () => {
    rmSync(patch, { force: true });
    if (isolatedHome) rmSync(isolatedHome, { recursive: true, force: true });
  };
  return new Promise<{
    code: number | null;
    detail: string;
    answer: string;
    workspace: string;
    loginResult?: LoginHarnessResult;
  }>(
    (resolve, reject) => {
      const child = spawn(
        dshBin,
        [
          '--profile',
          runProfile,
          '--patch',
          patch,
          '--approval-policy',
          'never',
          '--permission-mode',
          'workspace-write',
          '--json',
          '-',
        ],
        {
          cwd: workspace,
          env: {
            ...env,
            ...(isolatedHome ? { DSH_HOME: isolatedHome } : {}),
            ...(isolatedHome ? { DSH_TELEMETRY_DISABLED: '1' } : {}),
          },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );

      let stdoutLine = '';
      let answer = '';
      let harnessError = '';
      let stderr = '';
      let loginResult: LoginHarnessResult | undefined;
      const reports = new Set<string>();
      const browserCalls = new Set<string>();
      let browserError = '';
      const readEvent = (line: string) => {
        try {
          const event = JSON.parse(line) as {
            type?: string;
            text?: string;
            message?: string;
            reason?: { error?: { message?: string } };
            callId?: string;
            tool?: string;
            status?: string;
            result?: string;
          };
          if (event.type === 'final' && typeof event.text === 'string') {
            answer = event.text;
            harnessError = event.reason?.error?.message || harnessError;
          } else if (event.type === 'error' && typeof event.message === 'string') {
            harnessError = event.message;
          } else if (event.type === 'tool_call' && event.tool === 'report_login_result' && event.callId) {
            reports.add(event.callId);
          } else if (event.type === 'tool_call' && event.tool?.startsWith('mcp__playwright') && event.callId) {
            browserCalls.add(event.callId);
          } else if (event.type === 'tool_result' && event.callId && browserCalls.has(event.callId) && event.status === 'error') {
            browserError = event.result || '浏览器工具执行失败';
          } else if (event.type === 'tool_result' && event.callId && reports.has(event.callId) && event.status === 'completed' && typeof event.result === 'string') {
            loginResult = parseLoginHarnessResult(event.result);
          }
        } catch {
          // Partial JSON is buffered until close; other progress output is ignored.
        }
      };
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdin.end(prompt);
      child.stdout.on('data', (chunk: string) => {
        stdoutLine += chunk;
        const lines = stdoutLine.split('\n');
        stdoutLine = lines.pop() ?? '';
        for (const line of lines) readEvent(line);
      });
      child.stderr.on('data', (chunk: string) => {
        stderr = tail(stderr + chunk);
      });

      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
      }, options.timeoutMs ?? taskTimeoutMs);

      child.on('error', (error) => {
        clearTimeout(timer);
        cleanup();
        reject(error);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (stdoutLine.trim()) readEvent(stdoutLine);
        let detail = [harnessError, stderr, browserError].filter(Boolean).join('\n');
        if (timedOut) detail = '登录状态检查超时，请确认页面可访问后重试';
        for (const secret of [
          env.DEEPSEEK_API_KEY,
          ...(options.secrets ?? []),
        ]) {
          if (secret) {
            detail = detail.replaceAll(secret, '<REDACTED>');
            answer = answer.replaceAll(secret, '<REDACTED>');
            if (loginResult) {
              loginResult = parseLoginHarnessResult(JSON.stringify(loginResult).replaceAll(secret, '<REDACTED>'));
            }
          }
        }
        cleanup();
        resolve({
          code: timedOut ? 124 : code,
          detail: tail(detail),
          answer,
          workspace,
          ...(loginResult ? { loginResult } : {}),
        });
      });
    },
  );
}

export function runPublishTask(
  task: PublishTaskInfo,
  endpoint: string,
): Promise<TaskResult> {
  writeTaskFile(task);
  mkdirSync(resultsDir, { recursive: true });
  rmSync(resultFile(task.task_id), { force: true });
  const prompt = `读取 tasks/${task.task_id}.md，严格遵守文档中的全渠道固定执行步骤、该渠道专属步骤和唯一结果协议，在当前账号浏览器执行本任务。任务文件规定唯一结果文件为 results/${task.task_id}.json。完成或停止后立即结束，不得复用旧结果。`;

  return spawnHarness(task.task_id, endpoint, prompt).then(
    ({ code, detail }) => {
      try {
        return readResultFile(task.task_id);
      } catch {
        return {
          status: 'failed' as const,
          url: null,
          error_message:
            detail || `Harness 退出码 ${code ?? 'unknown'}，没有写回结果`,
          remaining_quota: null,
        };
      }
    },
  );
}
