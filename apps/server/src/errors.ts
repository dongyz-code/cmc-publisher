/** 与 CMC-AI 的默认错误码一致。参数类错误同样回 500。 */
export const DEFAULT_ERROR_CODE = 500;

export class ApiError extends Error {
  code: number;

  constructor(message: string, code = DEFAULT_ERROR_CODE) {
    super(message);
    this.code = code;
  }
}
