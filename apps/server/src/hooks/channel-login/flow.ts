import type { LoginBlock } from '@repo/types';
import type { LoginCheckResult } from '@/store/tasks.js';

/** Harness 校验结果结构；这里核对绑定身份，首次成功时允许自动绑定。 */
export function interpretLoginHarnessResult(
  result: {
    login_status: 'ready' | 'login_required';
    login_block: LoginBlock | null;
    error_message: string | null;
    account_identity: string | null;
  },
  expectedIdentity?: string | null,
): LoginCheckResult {
  const identity = result.account_identity?.trim() || null;
  if (
    expectedIdentity?.trim() &&
    identity &&
    identity !== expectedIdentity.trim()
  ) {
    return {
      login_status: 'login_required',
      login_block: null,
      error_message: '当前平台账号与已绑定身份不一致，请核对后重试',
      account_identity: identity,
    };
  }
  if (result.login_status === 'ready') {
    if (
      !identity ||
      result.login_block !== null ||
      result.error_message !== null
    ) {
      throw new Error('登录成功结果必须提供平台身份，且没有待处理验证或错误');
    }
    return { ...result, account_identity: identity };
  }
  return {
    ...result,
    error_message:
      result.error_message?.trim() ||
      '平台要求继续登录，请按页面提示完成下一步',
    account_identity: identity,
  };
}
