import { existsSync } from 'node:fs';
import { mountSessionMcp } from '@deepseek-ai/dsh-experimental-browser-use-runtime/mcp';
import Schema from '@deepseek-ai/schemastery';

export const name = 'repo-playwright-secrets';
export const inject = [
  'browserUse',
  'agents',
  'tools',
  'systemPrompt',
  'workingDirectory',
];

export const Config = Schema.object({
  mode: Schema.const('attach').required(),
  endpoint: Schema.string()
    .pattern(/^http:\/\/127\.0\.0\.1:\d+$/u)
    .required(),
  playwrightCli: Schema.string().pattern(/\S/u).required(),
  secretsFile: Schema.string().pattern(/\S/u),
  outputDir: Schema.string().pattern(/\S/u).required(),
  toolCallTimeoutMs: Schema.number().min(1),
});

export function apply(ctx, config) {
  registerLoginResult(ctx);
  const cli = config.playwrightCli;
  if (!existsSync(cli)) throw new Error(`Playwright MCP CLI not found: ${cli}`);
  const args = [
    cli,
    '--browser',
    'chromium',
    '--cdp-endpoint',
    config.endpoint,
  ];
  // Return Playwright's locator/navigation error before the outer MCP deadline.
  args.push(
    '--snapshot-boxes',
    '--output-dir',
    config.outputDir,
    '--timeout-action',
    '5000',
    '--timeout-navigation',
    '10000',
  );
  if (config.secretsFile) args.push('--secrets', config.secretsFile);

  const env = Object.fromEntries(
    Object.keys(process.env)
      .filter((key) => key.toUpperCase().startsWith('PLAYWRIGHT_MCP_'))
      .map((key) => [key, '']),
  );
  mountSessionMcp(ctx, {
    name: 'playwright-mcp',
    exclusive: true,
    command: process.execPath,
    args,
    env,
    ...(config.toolCallTimeoutMs === undefined
      ? {}
      : { toolCallTimeoutMs: config.toolCallTimeoutMs }),
  });
}

const LOGIN_RESULT_TOOL = 'report_login_result';

const nullableString = { oneOf: [{ type: 'string' }, { type: 'null' }] };
const loginResultSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'action_result',
    'login_status',
    'login_block',
    'error_message',
    'account_identity',
    'account_options',
    'qr_image_file',
    'next_action',
  ],
  properties: {
    action_result: {
      type: 'string',
      enum: ['not_applicable', 'completed', 'not_performed'],
    },
    login_status: { type: 'string', enum: ['ready', 'login_required'] },
    login_block: {
      oneOf: [
        { type: 'string', enum: ['password', 'sms', 'qr', 'captcha'] },
        { type: 'null' },
      ],
    },
    error_message: nullableString,
    account_identity: nullableString,
    account_options: { type: 'array', items: { type: 'string' } },
    qr_image_file: {
      oneOf: [{ type: 'string', enum: ['qr.png'] }, { type: 'null' }],
    },
    next_action: {
      type: 'string',
      enum: [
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
      ],
    },
  },
};

/** This tool returns observations only; it never touches the browser or retries an action. */
function registerLoginResult(ctx) {
  ctx.tools.register({
    name: LOGIN_RESULT_TOOL,
    description:
      '回传本次登录页面的实际观察和动作结果。所有浏览器操作结束后必须调用一次；成功返回后立即结束任务，不再操作页面。不要包含密码、验证码、Cookie 或手机号。',
    parameters: loginResultSchema,
    output: {
      schema: loginResultSchema,
      render: (_args, result) => [
        { type: 'text', text: JSON.stringify(result) },
      ],
    },
    async execute(result) {
      if (result.login_status === 'ready') {
        if (
          !result.account_identity?.trim() ||
          result.login_block !== null ||
          result.error_message !== null ||
          result.next_action !== 'none'
        ) {
          throw new Error(
            'ready 必须核对平台身份，login_block/error_message 为 null，next_action 为 none',
          );
        }
      } else if (
        !result.error_message?.trim() ||
        result.next_action === 'none'
      ) {
        throw new Error('login_required 必须说明真实页面状态和下一步');
      }
      return result;
    },
  });
}
