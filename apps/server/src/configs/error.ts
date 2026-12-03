import { useError } from '@/lib/utils/error.js';

/** 与 CMC-AI 的默认错误码一致。参数类错误同样回 500。 */
export const DEFAULT_ERROR_CODE = 500;

export class ApiError extends Error {
  code: number;

  constructor(message: string, code = DEFAULT_ERROR_CODE) {
    super(message);
    this.code = code;
  }
}

export const { messages, AppError, getPublicErrorMessage, toPublicError } =
  useError({
    messages: {
      'service.unavailable': ['Service unavailable', '服务异常'],
      'auth.unauthorized': [
        'Authentication failed. Please sign in again.',
        '认证失败，请重新登录',
      ],
      'invalid.params': ['Invalid parameters', '参数无效'],
    },
    defaultErrorKey: 'service.unavailable',
  });
