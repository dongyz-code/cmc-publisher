/** 服务监听地址。0.0.0.0 接受其他机器访问；账号浏览器调试口仍只绑定 127.0.0.1。 */
export const HOST = process.env.PUBLISHER_HOST || '0.0.0.0';

/** 服务端口 */
export const PORT = Number(process.env.PORT || 3090);

/** 一次性执行用的 profile，来自 headless 模板，不启动 Web UI。 */
export const runProfile = 'publisher-run';

export const taskTimeoutMs = Number(
  process.env.PUBLISHER_TASK_TIMEOUT_MS || 15 * 60 * 1000,
);

/** 同时执行的发布数。同一个账号仍然只会跑一条。 */
const configuredConcurrency = Number(
  process.env.PUBLISHER_QUEUE_CONCURRENCY || 5,
);
export const queueConcurrency =
  Number.isSafeInteger(configuredConcurrency) && configuredConcurrency > 0
    ? configuredConcurrency
    : 5;
