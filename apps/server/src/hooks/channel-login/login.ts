import { ApiError } from '@/configs/error.js';
import { checkAccount } from '@/hooks/channel-login/check.js';
import { requiredText } from '@/hooks/customer-content/params.js';

import type { TaskStore } from '@/store/tasks.js';

/** Compatibility endpoint: open/reuse the real browser and observe via Harness AI. */
export async function loginAccount(
  store: TaskStore,
  body: { account_id?: unknown },
) {
  const accountId = requiredText(body?.account_id);
  return checkAccount(store, { account_id: accountId });
}

/** Retained for older clients; verification codes are submitted through the login session. */
export async function submitCode(
  _store: TaskStore,
  _body: { account_id?: unknown; code?: unknown },
) {
  throw new ApiError('请在账号登录会话中提交验证码');
}
