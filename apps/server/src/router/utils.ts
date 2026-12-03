import { timingSafeEqual } from 'node:crypto';

import { useFastifyAuth } from '@repo/fastify';
import { ROOT } from '@/configs/env.js';
import { ApiError, AppError, toPublicError } from '@/configs/error.js';
import { DEFAULT_LOCALE, resolveRequestLocale } from '@/lib/utils/locale.js';

import type { APIRoutes } from '@repo/fastify';
import type { FastifyInstance } from 'fastify';
import type { API, CookieData, TokenData } from '@/types/index.js';

export const { authByCookie, cookieSign, cookieClear, jwtSign } =
  useFastifyAuth({
    TYPE_MODEL: {} as {
      token: TokenData;
      cookie: CookieData;
    },
    secret: ROOT.authorization.jwt_secret,
    serializeOptions: {
      secure: ROOT.MEDO_PROD,
      maxAge: ROOT.authorization.jwt_exp,
    },
  });

function sameSecret(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * 第三方调用。与 CMC 相同：`Authorization: Basic base64(app-id:app-secret)`。
 * 没有这个头时返回 undefined，交给 cookie。头在但不匹配则直接拒绝。
 */
export function appIdFromAuthorization(header: string | undefined) {
  if (!header) return undefined;
  const encoded = header.split(' ')[1];
  if (!encoded) throw new AppError('auth.unauthorized', {}, '401');
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  if (sep <= 0) throw new AppError('auth.unauthorized', {}, '401');
  const appId = decoded.slice(0, sep);
  const secret = decoded.slice(sep + 1);
  const apps = ROOT.authorization.apps ?? [];
  const match = apps.find(
    (item) => item['app-id'] === appId && item.available !== false,
  );
  if (!match || !sameSecret(secret, match['app-secret'])) {
    throw new AppError('auth.unauthorized', {}, '401');
  }
  return appId;
}

type RoutesAPI = APIRoutes<API>;

/** 路由辅助函数: API */
export function routeAPIHelper<Url extends keyof RoutesAPI>(
  data: RoutesAPI[Url] & { url: Url },
): RoutesAPI[Url] {
  return data;
}

/**
 * 错误/响应 拦截处理
 *
 * 默认错误码: 500
 *
 * 响应格式: { error: { code: string, msg: string } } / { data: unknown }
 */
export function fastifyInterceptBase(instance: FastifyInstance) {
  instance.decorateRequest('medoLocale', DEFAULT_LOCALE);
  instance.addHook('onRequest', async (request) => {
    request.medoLocale = resolveRequestLocale(request.headers);
  });

  /** 错误拦截 */
  instance.setErrorHandler(function (error, request, reply) {
    this.log.error(error);
    if (error instanceof ApiError) {
      reply.status(200).send(
        JSON.stringify({
          error: { code: error.code, msg: error.message },
        }),
      );
      return;
    }
    const publicError = toPublicError(error, request.medoLocale);
    reply.status(200).send(
      /** 避免 preSerialization 再次序列化 */
      JSON.stringify({
        error: { code: publicError.code, msg: publicError.msg },
      }),
    );
  });

  /** 响应拦截 */
  instance.addHook('preSerialization', (request, reply, payload, done) => {
    done(null, { data: payload });
  });
}

export { AppError };
