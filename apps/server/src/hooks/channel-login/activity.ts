import { ApiError } from '@/configs/error.js';

const active = new Set<string>();

export function assertLoginIdle(accountId: string) {
  if (active.has(accountId))
    throw new ApiError('正在检查该账号的登录状态，请稍候');
}

export async function withLoginLock<T>(
  accountId: string,
  run: () => Promise<T>,
): Promise<T> {
  assertLoginIdle(accountId);
  active.add(accountId);
  try {
    return await run();
  } finally {
    active.delete(accountId);
  }
}
