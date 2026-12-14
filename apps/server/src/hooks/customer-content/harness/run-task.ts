import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  harnessRunDir,
  datedTempDir,
  dshBin,
  dshHome,
  patchesDir,
  rootDir,
  stageManuscript,
} from '@/configs/dirs.js';
import { ApiError } from '@/configs/error.js';
import { harnessEnv, harnessModelPatch } from '@/configs/harness.js';
import { runProfile, taskTimeoutMs } from '@/configs/static.js';
import { loginFailure } from '@/hooks/channel-login/failure.js';
import { buildPublishTaskPrompt } from '@/hooks/customer-content/channels/prompt.js';
import {
  createHarnessLog,
  summarizeToolInput,
} from '@/hooks/customer-content/harness/harness-log.js';

import type { ChildProcess } from 'node:child_process';
import type { PublishTaskInfo } from '@repo/types';
import type { TaskResult } from '@/store/tasks.js';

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
    throw new ApiError(
      'Harness 登录依赖未就绪，请在仓库根目录执行 pnpm harness:init 后重试',
    );
  }
}

export function writeAttachPatch(
  taskId: string,
  endpoint: string,
  provider?: { name: string; config: Record<string, unknown> },
  reasoningEffort?: 'off' | 'low',
  artifactDir?: string,
) {
  if (!ENDPOINT_PATTERN.test(endpoint)) throw new Error('账号浏览器地址无效');
  mkdirSync(patchesDir, { recursive: true });
  const file = join(patchesDir, `${taskId}.cordis.yml`);
  const config: Record<string, unknown> = {
    mode: 'attach',
    endpoint,
    toolCallTimeoutMs: 30_000,
  };
  if (artifactDir) config.outputDir = artifactDir;
  writeFileSync(
    file,
    JSON.stringify(
      [
        ...harnessModelPatch(reasoningEffort),
        {
          insert: [
            { name: '@deepseek-ai/dsh-browser-use' },
            provider ?? {
              name: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp',
              config,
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

/** 只换模型，不附着浏览器。用于读稿和选择疾病。 */
export function writeModelPatch(taskId: string) {
  mkdirSync(patchesDir, { recursive: true });
  const file = join(patchesDir, `${taskId}.cordis.yml`);
  writeFileSync(file, JSON.stringify(harnessModelPatch(), null, 2), 'utf8');
  return file;
}

export function writeTaskFile(
  workspace: string,
  task: PublishTaskInfo,
  expectedIdentity?: string | null,
) {
  let manuscriptName = '';
  if (task.file_path) {
    manuscriptName = stageManuscript(workspace, task.file_path);
  }
  writeFileSync(
    join(workspace, 'task.md'),
    buildPublishTaskPrompt(
      task,
      expectedIdentity,
      'result.json',
      manuscriptName,
    ),
    'utf8',
  );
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
  if (
    data.status !== 'success' &&
    data.status !== 'reviewing' &&
    data.status !== 'failed'
  ) {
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
    ['success', 'reviewing'].includes(String(data.status)) &&
    (data.error_message !== null || data.url === null)
  ) {
    throw new Error('已提交结果必须提供 url 并将 error_message 设为 null');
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
  login_preference?: 'password' | 'qr';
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
    | 'confirm_sms'
    | 'provide_code'
    | 'scan_qr'
    | 'confirm_on_phone'
    | 'select_account'
    | 'solve_captcha'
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
  if (
    !['not_applicable', 'completed', 'not_performed'].includes(
      String(data.action_result),
    )
  ) {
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
  if (data.error_message !== null && typeof data.error_message !== 'string') {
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
      'confirm_sms',
      'provide_code',
      'scan_qr',
      'confirm_on_phone',
      'select_account',
      'solve_captcha',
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
  if (request.login_preference === 'qr' && request.action === 'start') {
    return `你是渠道登录流程执行者，当前 Harness 浏览器已附着到指定账号。所有页面观察和交互必须使用 browser-use 工具；禁止 shell、直接浏览器协议、页面脚本、DOM 操作或自行编写浏览器控制脚本。不得读取 Cookie、localStorage、浏览器配置文件或环境变量。

当前渠道登录优先方式为扫码，覆盖通用密码优先规则。已有登录态直接复用。先 browser_tabs 选择当前同一账号标签页，再 browser_snapshot 读取真实页面和地址。当前登录页面若有真实登录二维码，不切换账号密码登录；使用 browser_take_screenshot 对当前视口截取一次 PNG，设置 scale="device"，保存为 qr.png 并立即返回 scan_qr。不要使用 element/target 元素截图，微信二维码可能嵌在 iframe 中，元素截图会超时；不要调用 read_image 检查或反复重拍，也不要放大页面或尝试寻找二维码 canvas。只有 snapshot 确认页面没有登录二维码时，才按渠道规则使用其他登录方式。

start 时若当前页面已有身份或后台，从真实可见入口核对身份和后台可用性；如为空白页或无关站点才进入 login_url。已扫码待手机确认时返回 confirm_on_phone。不得把下载/打开 App 链接或帮助二维码当成登录二维码，也不唤起外部应用。observe/check 只观察，不点击、填写或发送短信。短信发送须经过用户确认；图片验证码或滑块要保留窗口并返回 solve_captcha。未知页面或无法继续的验证要写明页面上的实际提示。

每次导航、点击、填写或提交后等待页面稳定并重新 snapshot。不得操作其他账号，不得重复提交凭证或短信。登录成功必须同时确认目标管理后台可用、页面实际显示的平台身份且符合 expected_identity；扫码成功、URL 跳转或二维码消失都不代表 ready。身份不明、目标不符、账号选择或管理员绑定步骤未完成时保持 login_required。敏感值 input、login_name、saved_login_name、saved_password 只可作为精确秘密占位符使用，绝不写入命令、日志、结果或解释。发现二维码后只截当前视口一次：browser_take_screenshot 设置 type="png"、scale="device"、filename="qr.png"，不传 element/target；随后直接回报 scan_qr，不重试截图或调用 read_image。

扫码分支要尽快回传：至多 6 次浏览器工具调用完成选择标签页、snapshot、一次视口截图及必要的最终观察；不调用 read_image、browser_console_messages，不尝试 iframe/canvas/元素截图，不重试截图。若一次视口截图也失败，直接返回明确错误和 scan_qr 所需状态，不继续探测。

必须调用 report_login_result 工具回传一次，工具成功后结束。action_result 只能为 not_applicable/completed/not_performed；login_status 只能为 ready/login_required；login_block 只能为 password/sms/qr/captcha/null；next_action 只能为 none/provide_password/provide_phone/confirm_sms/provide_code/scan_qr/confirm_on_phone/select_account/solve_captcha/unsupported_challenge。ready 时必须含核验后的真实身份且 next_action=none；login_required 必须给出具体页面和下一步。结果示例：
{"action_result":"not_applicable","login_status":"login_required","login_block":"qr","error_message":"请使用对应平台 App 扫描登录二维码","account_identity":null,"account_options":[],"qr_image_file":"qr.png","next_action":"scan_qr"}

本平台登录步骤：
${request.login_steps}

本平台登录状态判断：
${request.login_check}
`;
  }
  const actionInstructions: Record<LoginHarnessRequest['action'], string> = {
    observe:
      '只读取当前标签页 snapshot 和 URL；不要导航、点击、刷新、输入或提交。图片验证码或滑块仍在时返回 solve_captcha，login_block 为 captcha；验证码消失后按真实页面返回 ready 或其他下一步。',
    check:
      '读取当前标签页。如果当前是空白页或无关站点，导航到 login_url 并等待页面稳定；如果已在指定渠道登录页、认证域或管理后台则保留当前页面。管理后台框架里仍能看到当前账号时，即使内容区是 404 或提示无权访问，也保留当前页面，不要改去 login_url。完成后只观察，不点击、不输入、不提交、不发送验证码。',
    start:
      '先读取当前标签页。若首页已出现账号卡片、创作中心或已登录身份，先从真实可见的管理入口核对后台，不要重新找登录按钮或重复提交凭证。若已在指定渠道后台或认证域就留在当前页；管理后台框架里仍能看到当前账号时，即使内容区是 404 或提示无权访问，也留在当前页，不要改去 login_url。若为空白页或无关站点，导航到 login_url 并等待页面稳定。然后按渠道登录步骤判断当前阶段。密码优先：仅在确认当前可见的账号密码表单且提供了凭证时自动填写并提交一次；默认短信或扫码页面先寻找真实可用的密码入口。密码被明确拒绝或需要追加验证时，按页面和渠道步骤选择实际可用方式，不重复提交相同失败密码。需要短信但尚未发送时先停止：平台已指定当前账号唯一的绑定手机号且无需填写或选择号码时，返回 confirm_sms，让用户确认发送，不索要手机号；需要填写或选择号码时返回 provide_phone。不得在 start 中发送短信。已经明确发送成功才返回 provide_code，不自动重复发送。页面显示真实登录二维码时只对当前视口调用一次 browser_take_screenshot，参数为 type="png"、scale="device"、filename="qr.png"，不传 element/target；不读图、不放大、不重拍，立即返回 scan_qr。已扫描待手机确认时返回 confirm_on_phone。当前页面出现可见的图片验证码或滑块时，不要点击、刷新或代填，返回 solve_captcha，login_block 为 captcha。未知页面或所有登录方式都不可用时才返回 unsupported_challenge。',
    respond_password:
      '只在当前页面存在明确的账号密码表单时，使用本次 input 作为密码和 login_name 作为登录名填写并提交一次。随后重新 snapshot 判断结果；相同失败凭证不重试，密码不通或需要额外验证时按密码优先策略选择实际可用的短信或扫码方式。需要短信但尚未发送时，平台已指定当前账号唯一的绑定手机号且无需填写或选择号码则返回 confirm_sms，让用户确认发送，不索要手机号；需要填写或选择号码时返回 provide_phone。不得在 respond_password 中发送短信；平台已自动发送成功时返回 provide_code。出现图片验证码或滑块时不要代操作，返回 solve_captcha。',
    request_sms:
      '本动作只会在用户确认发送或提交所需手机号后执行。只在当前页面明确显示短信登录或安全验证且没有滑块/图形验证码时请求一次短信。平台已指定当前账号唯一的绑定手机号（可为脱敏号码）且无需填写或选择号码时，直接点击一次发送验证码，不要求再次确认或补全号码。需要填写手机号且提供了 login_name 时，使用该用户本次提交的手机号填写；未提供时返回 provide_phone，不猜测号码。随后 snapshot 确认短信已发送再返回 provide_code；遇到图片验证码或滑块时不要点击，返回 solve_captcha。收件人不明确、身份不匹配或其他条件不满足时不点击，并返回具体下一步。已有发送成功提示或倒计时时不重发；请求结果不明确时不重试。',
    respond_code:
      '只在当前页面存在明确的短信验证码表单时，使用本次 input 填写并提交一次。随后重新 snapshot 判断结果；绝不重试验证码。',
    select_account:
      '只从页面当前可见选项中选择与 input 完全一致的账号，然后重新 snapshot 核对身份。',
  };

  return `你是渠道登录流程执行者，当前 Harness 浏览器已附着到指定账号的唯一会话。页面观察和所有页面交互必须使用 browser-use 工具；禁止 shell、直接浏览器协议、页面脚本、DOM 操作或自行编写浏览器控制脚本。不得读取 Cookie、localStorage、浏览器配置文件或环境变量。

本次请求（敏感值已替换为占位符，不要尝试还原或输出）：
${JSON.stringify(request)}

当前登录策略（优先于渠道步骤）：密码优先，不是密码唯一；已有登录态直接复用。默认短信或扫码页面先寻找可用密码入口，包括表单或登录按钮下方的切换选项；视口裁切时先扩大窗口或滚动观察，不能仅因没有初始密码框就判定密码不可用。有可用密码表单时优先使用。密码不可用或平台要求补充验证时，由 AI 根据真实页面决定转验证码或扫码，向 CMC-AI 返回具体原因及所需输入，不能仅因密码不通就结束。尚未提供密码不等于密码失败。短信发送规则：发送前必须等待用户确认，只有 request_sms 可以点击发送；start/respond_password/observe/check 不发送短信。平台明确指定当前账号唯一的绑定手机号（包括脱敏显示）且无需填写或选择号码时，返回 confirm_sms，说明等待用户确认发送，不要求输入、补全或确认手机号；仅凭账号昵称不能推断收件人。需要填写或选择号码时返回 provide_phone，由 request_sms 使用用户提交的号码继续。用户确认发送后 request_sms 才可向页面已绑定的手机号请求一次验证码；身份冲突或收件人不明确时停止。已出现发送成功提示或倒计时时直接返回 provide_code，不重发；本次最多发送一次，发送结果不明确时不重试。observe/check 不发送短信。扫码须使用实际登录二维码；不得重复提交失败密码、重复请求短信或绕过安全验证。观察/检查只识别状态；启动/密码响应动作可选择登录方式，已在验证码或扫码中等待时保留该流程，不强制切回密码。

本平台登录步骤：
${request.login_steps}

本平台登录状态判断：
${request.login_check}

执行本次动作：
${actionInstructions[request.action]}

如果页面出现真实登录二维码，必须用 browser_snapshot 获取二维码元素引用，并用 browser_take_screenshot 对该元素单独截图，设置 type="png"、scale="device"，保存为 qr.png。不要截整页后缩小二维码，也不要压缩、转 JPEG 或重绘。若无法单独定位二维码元素，放大页面/浏览器并裁剪到二维码区域，使二维码占图片主要面积。

必须按以下顺序执行：先 browser_tabs 列出并选择当前同一账号标签页使其激活，再 browser_snapshot 读取当前标签页和完整地址；执行本次动作允许的步骤；每次导航、点击、填表或提交后等待页面稳定，再调用 browser_snapshot 读取真实结果。不要根据 URL 单独判定成功。不点击唤起桌面APP或下载客户端的链接。出现 Open xdg-open/打开外部应用提示是浏览器原生协议确认，不是验证码；仅用官方工具取消或 Escape，不授权外部程序；工具无法处理则明确报告原生提示阻塞，不能继续假定网页点击生效。不得操作其他账号或无关标签页，不得切换账号；只有点击当前账号真实管理入口产生的新后台标签页，才可选择它继续核对。当前选中登录方式里实际可见且阻塞操作的图片验证码或滑块返回 solve_captcha，login_block 为 captcha，并停止点击和刷新，把窗口留给用户完成；其他隐藏页签中的验证码不代表当前步骤受阻。未知页面或无法继续的验证才返回 unsupported_challenge。身份不明或页面与规则不符时写清楚实际页面提示。

敏感输入规则：input、login_name、saved_login_name、saved_password 只可作为 browser_type/browser_fill_form 的精确秘密占位符使用，例如 SECRET_LOGIN_1；绝不把真实值放入命令、代码、结果、日志或解释。只可在当前动作明确允许时使用对应字段。

动作结果必须如实填写：observe/check 填 not_applicable；任何其他动作，只有你实际完成页面动作并在之后的 browser_snapshot 观察到新状态，才能填 completed。未能安全执行或页面未确认动作时填 not_performed，并说明真实原因。

成功判定：只有目标渠道管理后台实际可用，页面可见平台身份，且身份符合 expected_identity（如已设置）时才返回 ready。已登录框架内的 404 或无权访问，只要页面仍能看到平台身份，就按 ready 处理。ready 必须包含页面上实际观察到的 account_identity。短信、二维码已扫描但待手机确认、账号选择、注册/绑定/入驻均不是 ready。二维码必须以 PNG、device 分辨率单独截图保存为 qr.png；成功时 qr_image_file 写 "qr.png"；非二维码写 null。

结果必须调用 report_login_result 工具回传一次，工具成功后立即结束；最终回复只重复该 JSON。不得只说准备做什么。恢复规则：普通入口的定位错误、隐藏元素或工具超时不是验证码，也不直接交给人工。先用最新 snapshot 重新确认弹窗是否仍打开、当前登录页签、按钮是否可见及是否属于当前表单；可用 browser_tabs 重新选择当前同一账号标签页使其激活，禁止新建标签页或切换账号；必要时 browser_resize 恢复桌面尺寸，再取新引用。不得把输入框值写进解释或结果。最多进行一轮恢复，普通入口可改用确认可见的正确入口。涉及登录提交或发送验证码，只有原始工具日志明确停在点击前（例如等待元素可见/稳定，且没有 performing click action、click action done 或提交后等待导航），并且新快照确认仍是同一未提交表单、没有发送成功提示、没有错误或验证挑战时，才可纠正目标后尝试一次；有任何已派发或结果不明证据则不重交，明确回传“提交结果未确认”。填写后弹窗消失时先观察真实登录结果，不能因为 URL 没变就宣称未提交。密码错误、短信已发送、验证码错误、提交已派发均不得重复。最多 16 次浏览器工具调用，预留最后一次观察和结果回传；恢复仍失败才回传真实原因和所需用户操作，禁止泛称“需要人工确认”。

结果格式：
{"action_result":"not_applicable","login_status":"login_required","login_block":null,"error_message":"具体页面提示和下一步","account_identity":null,"account_options":[],"qr_image_file":null,"next_action":"unsupported_challenge"}
字段约束：action_result 只能是 not_applicable/completed/not_performed；login_status 只能是 ready/login_required；login_block 只能是 password/sms/qr/captcha/null；next_action 只能是 none/provide_password/provide_phone/confirm_sms/provide_code/scan_qr/confirm_on_phone/select_account/solve_captcha/unsupported_challenge；account_options 只能列当前页面实际可见选项。ready 时 login_block 和 error_message 为 null、account_identity 为非空真实身份、next_action 为 none。login_required 必须给出具体 error_message 且 next_action 不能为 none。等待确认短信发送时 next_action 为 confirm_sms、login_block 为 sms，error_message 说明“请确认发送短信验证码”，不要要求输入手机号。`;
}

export async function runLoginHarness(
  endpoint: string,
  request: LoginHarnessRequest,
  signal?: AbortSignal,
) {
  const id = `login-${request.account_id}-${randomUUID()}`;
  let workspace: string | undefined;
  try {
    workspace = mkdtempSync(join(datedTempDir(), `${id}-`));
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
    const result = await spawnHarness(id, endpoint, prompt, {
      timeoutMs: 120_000,
      isolated: true,
      signal,
      provider: {
        name: '@repo/dsh-playwright-secrets',
        config: {
          mode: 'attach',
          endpoint,
          playwrightCli: playwrightCliPath(
            join(rootDir, '.dsh/profiles/publisher-run'),
          ),
          ...(secretFile ? { secretsFile: secretFile } : {}),
          outputDir: workspace,
          toolCallTimeoutMs: 30_000,
        },
      },
      workspace,
      secrets: Object.values(secretValues),
    });
    if (result.code !== 0) {
      throw new Error(
        result.detail || `Harness 退出码 ${result.code ?? 'unknown'}`,
      );
    }
    if (!result.loginResult) {
      throw new Error(
        result.detail ||
          'Harness 未调用 report_login_result 回传登录结果；本次状态未确认，未自动重试登录动作',
      );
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
    throw loginFailure(error, [
      request.input,
      request.login_name,
      request.saved_login_name,
      request.saved_password,
    ]);
  } finally {
    if (workspace) rmSync(workspace, { recursive: true, force: true });
  }
}

function assertHarnessNode() {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  // dsh 的入口用 import.meta.main 判断是否执行；该属性从 22.18 才有，更早的版本会空退出。
  if (major > 22 || (major === 22 && minor >= 18)) return;
  throw new Error(
    `Harness 需要 Node.js 22.18 或更高版本，当前是 ${process.version}。请切换到 Node 24 后重启服务。`,
  );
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
    /** 不附着浏览器，只让模型读取工作目录里的稿件。 */
    textOnly?: boolean;
    /** 超时后写给调用方的原因。登录核对沿用默认文案。 */
    timeoutMessage?: string;
    reasoningEffort?: 'off' | 'low';
    /** 截图和页面快照目录，必须位于 workspace 内。 */
    artifactDir?: string;
    signal?: AbortSignal;
  } = {},
) {
  assertHarnessNode();
  const env = harnessEnv();
  const isolatedHome = options.isolated
    ? mkdtempSync(join(datedTempDir(), 'dsh-login-home-'))
    : null;
  const workspace = options.workspace ?? rootDir;
  if (isolatedHome) {
    // A directory symlink needs Developer Mode or an elevated token on Windows.
    symlinkSync(
      join(dshHome, 'profiles'),
      join(isolatedHome, 'profiles'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    mkdirSync(join(isolatedHome, 'sessions'), { recursive: true });
  }
  const patch = options.textOnly
    ? writeModelPatch(patchId)
    : writeAttachPatch(
        patchId,
        endpoint,
        options.provider,
        options.reasoningEffort,
        options.artifactDir,
      );
  const cleanup = () => {
    rmSync(patch, { force: true });
    if (isolatedHome) {
      try {
        unlinkSync(join(isolatedHome, 'profiles'));
      } catch {
        // The link is absent when setup failed before it was created.
      }
      rmSync(isolatedHome, { recursive: true, force: true });
    }
  };
  return new Promise<{
    code: number | null;
    detail: string;
    answer: string;
    workspace: string;
    loginResult?: LoginHarnessResult;
  }>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        dshBin,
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
        detached: process.platform !== 'win32',
        env: {
          ...env,
          DSH_HOME: isolatedHome ?? dshHome,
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
    const toolStarted = new Map<string, number>();
    let browserError = '';
    const harnessLog = createHarnessLog(patchId, [
      env.DEEPSEEK_API_KEY,
      ...(options.secrets ?? []),
    ]);
    harnessLog.write('start');
    const readEvent = (line: string) => {
      try {
        const event = JSON.parse(line) as {
          type?: string;
          text?: string;
          message?: string;
          phase?: string;
          turn?: number;
          step?: number;
          reason?: { kind?: string; error?: { message?: string } };
          callId?: string;
          tool?: string;
          status?: string;
          result?: string;
          input?: unknown;
          arguments?: unknown;
          args?: unknown;
          usage?: { inputTokens?: number; outputTokens?: number };
        };
        if (event.type === 'status' && event.phase) {
          const tokens = event.usage
            ? ` in=${event.usage.inputTokens ?? '-'} out=${event.usage.outputTokens ?? '-'}`
            : '';
          harnessLog.write(
            `status ${event.phase} turn=${event.turn ?? '-'} step=${event.step ?? '-'}${tokens}`,
          );
        } else if (event.type === 'text' && event.text) {
          harnessLog.write(`text ${summarizeToolInput(event.text)}`);
        } else if (event.type === 'final' && typeof event.text === 'string') {
          answer = event.text;
          harnessError = event.reason?.error?.message || harnessError;
          harnessLog.write(
            `final ${event.reason?.kind ?? ''} ${summarizeToolInput(event.text)}`,
          );
        } else if (
          event.type === 'error' &&
          typeof event.message === 'string'
        ) {
          harnessError = event.message;
          harnessLog.write(`error ${summarizeToolInput(event.message)}`);
        } else if (event.type === 'tool_call' && event.tool) {
          if (event.callId) toolStarted.set(event.callId, Date.now());
          const input = event.input ?? event.arguments ?? event.args;
          harnessLog.write(`call ${event.tool} ${summarizeToolInput(input)}`);
          if (event.tool === 'report_login_result' && event.callId)
            reports.add(event.callId);
          if (event.tool.startsWith('mcp__playwright') && event.callId)
            browserCalls.add(event.callId);
        } else if (event.type === 'tool_result' && event.callId) {
          const waited = toolStarted.get(event.callId);
          const seconds =
            waited == null
              ? ''
              : ` ${((Date.now() - waited) / 1000).toFixed(1)}s`;
          harnessLog.write(
            `result ${event.status ?? ''}${seconds} ${summarizeToolInput(event.result ?? '')}`,
          );
          if (browserCalls.has(event.callId) && event.status === 'error') {
            browserError = event.result || '浏览器工具执行失败';
          }
          if (
            reports.has(event.callId) &&
            event.status === 'completed' &&
            typeof event.result === 'string'
          ) {
            loginResult = parseLoginHarnessResult(event.result);
          }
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
    let aborted = false;
    const abortHarness = () => {
      aborted = true;
      terminateHarnessProcess(child);
    };
    const removeAbortListener = () =>
      options.signal?.removeEventListener('abort', abortHarness);
    if (options.signal?.aborted) abortHarness();
    else
      options.signal?.addEventListener('abort', abortHarness, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      terminateHarnessProcess(child);
    }, options.timeoutMs ?? taskTimeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      removeAbortListener();
      harnessLog.write(`spawn-error ${error.message}`);
      cleanup();
      reject(error);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      removeAbortListener();
      if (stdoutLine.trim()) readEvent(stdoutLine);
      let detail = [harnessError, stderr, browserError]
        .filter(Boolean)
        .join('\n');
      if (timedOut)
        detail =
          options.timeoutMessage ?? '登录状态检查超时，请确认页面可访问后重试';
      else if (aborted) detail = 'Harness 已因登录取消而停止';
      for (const secret of [env.DEEPSEEK_API_KEY, ...(options.secrets ?? [])]) {
        if (secret) {
          detail = detail.replaceAll(secret, '<REDACTED>');
          answer = answer.replaceAll(secret, '<REDACTED>');
          if (loginResult) {
            loginResult = parseLoginHarnessResult(
              JSON.stringify(loginResult).replaceAll(secret, '<REDACTED>'),
            );
          }
        }
      }
      harnessLog.write(`close code=${timedOut ? 124 : (code ?? 'null')}`);
      cleanup();
      resolve({
        code: timedOut ? 124 : code,
        detail: tail(detail),
        answer,
        workspace,
        ...(loginResult ? { loginResult } : {}),
      });
    });
  });
}

const terminatingHarnesses = new WeakSet<ChildProcess>();

function terminateHarnessProcess(child: ChildProcess) {
  if (terminatingHarnesses.has(child)) return;
  if (!child.pid) {
    child.once('spawn', () => terminateHarnessProcess(child));
    return;
  }
  terminatingHarnesses.add(child);
  if (process.platform === 'win32') {
    const result = spawnSync(
      'taskkill.exe',
      ['/PID', String(child.pid), '/T', '/F'],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
    );
    if (result.status === 0 || child.exitCode !== null) return;
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // The process may have exited between the check and signal.
      }
    }
    const pid = child.pid;
    const forceTimer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // The process group may already have exited.
        }
      }
    }, 1000);
    forceTimer.unref();
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // The process may have exited between the check and signal.
  }
}

export function runPublishTask(
  task: PublishTaskInfo,
  endpoint: string,
  expectedIdentity?: string | null,
): Promise<TaskResult> {
  const workspace = harnessRunDir(task.task_id);
  const resultPath = join(workspace, 'result.json');
  const artifactDir = join(workspace, 'browser');
  rmSync(resultPath, { force: true });
  writeTaskFile(workspace, task, expectedIdentity);
  const prompt = `读取当前工作目录的 task.md，严格遵守文档中的全渠道固定执行步骤、该渠道专属步骤和唯一结果协议，在当前账号浏览器执行本任务。唯一结果文件是当前工作目录的 result.json。截图、页面快照和控制台日志只写当前工作目录的 browser/。只读写当前工作目录里的文件。完成或停止后立即结束，不得复用旧结果。`;

  return spawnHarness(task.task_id, endpoint, prompt, {
    workspace,
    artifactDir,
    reasoningEffort: task.review_only ? 'off' : undefined,
    timeoutMessage: '发布执行超时，提交状态不确定，需人工核对；不要重试',
  }).then(({ code, detail }) => {
    try {
      const raw = readFileSync(resultPath, 'utf8');
      return parseResultText(raw);
    } catch {
      return {
        status: 'failed' as const,
        url: null,
        error_message: `${detail || `Harness 退出码 ${code ?? 'unknown'}，没有写回有效结果`}；提交状态不确定，需人工核对；不要重试`,
        remaining_quota: null,
      };
    }
  });
}
