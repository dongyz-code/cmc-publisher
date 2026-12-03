import jsonwebtoken from 'jsonwebtoken';

import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SignOptions, VerifyOptions } from 'jsonwebtoken';

/** 身份认证的 token 和 cookie 数据格式 */
type TokenAndCookie<K extends string> = {
  /** token 解析后的数据格式 */
  token: Record<string, unknown>;
  /** cookie 解析后的数据格式 */
  cookie: {
    [key in K]: string;
  } & { token: string };
};

/**
 * https://www.fastify.cn/docs/latest/Reference/Decorators/#decorate-request
 *
 * 身份认证信息写入使用装饰器
 *
 * fastify.decorateRequest('tokenPayload', null);
 *
 * declare module 'fastify' {
 *   interface FastifyRequest {
 *     tokenPayload: null;
 *   }
 * }
 *
 * 每次 onRequest 必须重置 tokenPayload
 */
export function useFastifyAuth<T extends TokenAndCookie<string>>({
  secret,
  serializeOptions,
}: {
  /** 模板(仅用于类型提示) */
  TYPE_MODEL: T;
  /** 密钥 */
  secret: string;
  /** 自定义 cookie 默认选项 */
  serializeOptions?: CookieSerializeOptions;
}) {
  const cookieSerializeOptions: CookieSerializeOptions = {
    signed: true,
    httpOnly: true,
    sameSite: 'strict',
    secure: true,
    maxAge: 60 * 60,
    path: '/',
    ...serializeOptions,
  };

  /** 存储所有的 cookie id，便于后续清空 */
  const cookieIdSet = new Set<string>();

  function jwtSign(data: T['token'], sign?: SignOptions) {
    return jsonwebtoken.sign(data, secret, {
      expiresIn: cookieSerializeOptions.maxAge,
      ...sign,
    });
  }

  function jwtVerify(token: string, verify?: VerifyOptions) {
    return jsonwebtoken.verify(token, secret, verify) as T['token'] & {
      /** 签发时间（秒） */
      iat: number;
      /** 过期时间（秒） */
      exp: number;
    };
  }

  function cookieSign(reply: FastifyReply, cookies: T['cookie']) {
    Object.keys(cookies).forEach((name) => {
      cookieIdSet.add(name);
      reply.setCookie(name, cookies[name], cookieSerializeOptions);
    });
  }

  function cookieClear(reply: FastifyReply) {
    /** 必须始终清理已知会话 cookie；不能只依赖 cookieIdSet（进程重启 / 未在本进程签过 cookie 时集合为空，clear 会变成空操作） */
    const names = new Set<string>(['token', ...cookieIdSet]);
    names.forEach((name) => {
      reply.clearCookie(name, cookieSerializeOptions);
    });
  }

  async function authByCookie(req: FastifyRequest) {
    const token = req.cookies['token'];
    if (token) {
      const { valid, value } = req.unsignCookie(token);
      if (valid && value) {
        return { token, tokenPayload: jwtVerify(value) };
      }
    }
    throw new Error('invalid token');
  }

  return {
    /** jwt 签名 */
    jwtSign,
    /** 追加 cookie 到 reply */
    cookieSign,
    /** 清除所有的 cookie */
    cookieClear,
    /** Cookie 认证, 成功返回 token 和 tokenPayload，失败返回 undefined 或者 抛出异常 */
    authByCookie,
  };
}
