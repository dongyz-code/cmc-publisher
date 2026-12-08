import type { TaskResult } from '@/store/tasks.js';

/** 浏览器执行时停下来用的原句。结果和登录检查都认这一句。 */
export const LOGIN_REQUIRED = '需要重新登录';

export function needsLogin(result: TaskResult) {
  return (
    result.status === 'failed' &&
    Boolean(result.error_message?.includes(LOGIN_REQUIRED))
  );
}
