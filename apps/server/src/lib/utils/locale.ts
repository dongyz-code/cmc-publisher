import type { AppLocale } from '../type.js';

export const DEFAULT_LOCALE: AppLocale = 'zh-CN';

export function resolveRequestLocale(headers: {
  'accept-language'?: string | string[];
}): AppLocale {
  const value = headers['accept-language'];

  if (!value) {
    return DEFAULT_LOCALE;
  }

  const raw = Array.isArray(value) ? value[0] : value;
  return raw.toLowerCase().startsWith('en') ? 'en-US' : DEFAULT_LOCALE;
}
