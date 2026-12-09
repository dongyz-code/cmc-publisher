import { ROOT } from './env.js';

/** 密钥仅通过子进程环境传给 Harness，不写入任务文件或 patch。 */
export function harnessEnv(): NodeJS.ProcessEnv {
  const apiKey = ROOT.AI?.deepseek?.apiKey?.trim();
  if (!apiKey) {
    throw new Error(
      '请在 packages/configs/.conf/conf.json 中配置 AI.deepseek.apiKey',
    );
  }
  return {
    ...process.env,
    DEEPSEEK_API_KEY: apiKey,
    DEEPSEEK_BASE_URL:
      ROOT.AI?.deepseek?.baseUrl?.trim() ||
      'https://api.deepseek.com/anthropic',
  };
}

/** 复用 CMC-AI 的 OpenAI 兼容地址时，切换到 Harness 自带的 pi-ai 适配器。 */
export function harnessModelPatch(reasoningEffort?: 'off' | 'low') {
  const config = ROOT.AI?.deepseek;
  const baseUrl =
    config?.baseUrl?.trim() || 'https://api.deepseek.com/anthropic';
  const protocol =
    config?.protocol ||
    (new URL(baseUrl).pathname.includes('/anthropic') ? 'anthropic' : 'openai');
  if (protocol === 'anthropic') {
    return config?.model
      ? [
          {
            id: 'agent-default-model',
            config: {
              provider: 'deepseek-official',
              model: config.model,
              ...(reasoningEffort ? { reasoningEffort } : {}),
            },
          },
        ]
      : [];
  }
  const model = config?.model?.trim() || 'deepseek-v4.1-flash';
  return [
    { id: 'llm-deepseek', disabled: true },
    {
      id: 'llm-pi-ai',
      config: {
        providers: {
          'publisher-deepseek': {
            apiKeyEnv: 'DEEPSEEK_API_KEY',
            api: 'openai-completions',
            baseURL: baseUrl,
            reasoning: reasoningEffort ?? 'low',
            models: [
              {
                id: model,
                input: ['text', 'image'],
                contextWindow: 1_048_576,
                maxTokens: 8192,
                reasoningEfforts: {
                  off: null,
                  low: 'low',
                  high: 'high',
                  max: 'max',
                },
                compat: {
                  thinkingFormat: 'deepseek',
                  supportsReasoningEffort: true,
                },
              },
            ],
            retryPolicy: { mode: 'normal', maxRetries: 0 },
          },
        },
      },
    },
    {
      id: 'agent-default-model',
      config: {
        provider: 'publisher-deepseek',
        model,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      },
    },
  ];
}
