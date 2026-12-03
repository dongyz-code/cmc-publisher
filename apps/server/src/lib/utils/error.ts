import type { AppLocale } from '../type.js';

type PlaceholderNames<T extends string> =
  T extends `${string}{${infer Name}}${infer Rest}`
    ? Name | PlaceholderNames<Rest>
    : never;

/* 将消息中的占位符替换为对应的参数值。 */
function interpolate(message: string, params: Record<string, unknown>) {
  return message.replace(/\{(\w+)\}/g, (_, key: string) => {
    return String(params[key] ?? `{${key}}`);
  });
}

/* 统一处理工具类错误 */
export function useError<
  const T extends Record<string, [en: string, zh: string]>,
>({
  messages,
  defaultErrorKey,
  defaultErrorCode = '500',
  defaultLocale = 'zh-CN',
}: {
  messages: T;
  defaultErrorKey: keyof T;
  defaultErrorCode?: string;
  defaultLocale?: AppLocale;
}) {
  type PublicErrorKey = keyof T;

  type ParamNames<K extends PublicErrorKey> = PlaceholderNames<T[K][number]>;

  type ErrorParams<K extends PublicErrorKey> = [ParamNames<K>] extends [never]
    ? Record<string, never>
    : Record<ParamNames<K>, string | number>;

  class AppError<K extends PublicErrorKey> extends Error {
    readonly key: K;
    readonly params: ErrorParams<K>;
    readonly code: string;

    constructor(key: K, params: ErrorParams<K>, code = defaultErrorCode) {
      super(getPublicErrorMessage(key, defaultLocale, params));

      this.key = key;
      this.params = params;
      this.code = code;
    }
  }

  function getPublicErrorMessage<K extends PublicErrorKey>(
    key: K,
    locale: AppLocale,
    params: ErrorParams<K>,
  ) {
    const pair = messages[key];
    return interpolate(locale === 'en-US' ? pair[0] : pair[1], params);
  }

  function toPublicError(error: unknown, locale: AppLocale) {
    if (error instanceof AppError) {
      return {
        code: error.code,
        msg:
          locale === defaultLocale
            ? error.message
            : getPublicErrorMessage(error.key, locale, error.params as any),
      };
    }
    return {
      code: defaultErrorCode,
      msg: getPublicErrorMessage(defaultErrorKey, locale, {} as any),
    };
  }

  return {
    messages,
    /** 错误类，初始化后请勿修改 */
    AppError,
    /** 获取公共错误消息 */
    getPublicErrorMessage,
    /** 转换为公共错误对象 */
    toPublicError,
  };
}
