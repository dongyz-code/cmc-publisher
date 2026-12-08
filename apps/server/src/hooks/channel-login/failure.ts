import { ROOT } from '@/configs/env.js';
import { ApiError } from '@/configs/error.js';

/** A login diagnostic can cross the API boundary only after credential redaction. */
export function loginFailure(
  error: unknown,
  secrets: (string | null | undefined)[] = [],
) {
  let message =
    error instanceof Error ? error.message : '登录执行失败，未返回错误详情';
  for (const secret of [ROOT.AI?.deepseek?.apiKey?.trim(), ...secrets]) {
    if (secret) message = message.replaceAll(secret, '[已隐藏]');
  }
  message = message
    .replace(/(Authorization\s*[:=]\s*)(?:Basic|Bearer)\s+\S+/giu, '$1[已隐藏]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/giu, '$1[已隐藏]@');
  return new ApiError(
    message.trim().slice(0, 1500) || '登录执行失败，未返回错误详情',
  );
}
