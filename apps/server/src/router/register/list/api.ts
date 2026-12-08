import { AppError } from '@/configs/error.js';
import { routesMap } from '@/router/routes-one/index.js';
import {
  appIdFromAuthorization,
  authByCookie,
  fastifyInterceptBase,
} from '@/router/utils.js';

import type { FastifyInstance } from 'fastify';
import type { TaskStore } from '@/store/tasks.js';
import type { TokenData } from '@/types/index.js';

const apiPublicUrls = new Set(['/auth/login', '/auth/logout']);

const apiLoginRoutes = routesMap.api.filter((x) => apiPublicUrls.has(x.url));
const apiExcludeLoginRoutes = routesMap.api.filter(
  (x) => !apiPublicUrls.has(x.url),
);

/** /auth Nginx认证接口; 验证 Header.Cookie */
export function registerAuth(instance: FastifyInstance) {
  instance.register((instance, _options, done) => {
    instance.addHook('onRequest', async (request, reply) => {
      try {
        await authByCookie(request);
        return reply.status(200).send();
      } catch {
        return reply.status(401).send();
      }
    });
    instance.route({
      url: '/auth',
      method: ['GET', 'POST'],
      handler: async () => 'ok',
    });
    done();
  });
}

/** /api/ 开头的路由 */
export function registerApi(instance: FastifyInstance, store: TaskStore) {
  /** /login 本地接口; 不验证 */
  instance.register(
    (instance, _options, done) => {
      fastifyInterceptBase(instance);

      apiLoginRoutes.forEach((item) => instance.route(item));

      done();
    },
    { prefix: '/api' },
  );

  /** /api/ 本地接口; 验证 Header.Cookie */
  instance.register(
    (instance, _options, done) => {
      fastifyInterceptBase(instance);

      instance.decorate('taskStore', store);
      instance.decorateRequest(
        'medoTokenPayload',
        null as unknown as TokenData,
      );
      instance.addHook('onRequest', async (request) => {
        const appId = appIdFromAuthorization(request.headers.authorization);
        if (appId) {
          request.medoTokenPayload = { user_id: appId, app_id: appId };
          return;
        }
        try {
          request.medoTokenPayload = (await authByCookie(request)).tokenPayload;
        } catch {
          throw new AppError('auth.unauthorized', {}, '401');
        }
      });

      apiExcludeLoginRoutes.forEach((item) => instance.route(item));

      done();
    },
    { prefix: '/api' },
  );
}
