/** 服务端口 */
export const PORT = Number(process.env.PORT || 3090);

/** 一次性执行用的 profile，来自 headless 模板，不启动 Web UI。 */
export const runProfile = 'publisher-run';

export const taskTimeoutMs = Number(process.env.PUBLISHER_TASK_TIMEOUT_MS || 15 * 60 * 1000);

/** 同时执行的发布数。同一个账号仍然只会跑一条。 */
export const queueConcurrency = Math.max(
  1,
  Number(process.env.PUBLISHER_QUEUE_CONCURRENCY || 1),
);
