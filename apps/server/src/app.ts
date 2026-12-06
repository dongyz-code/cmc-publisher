import { mkdirSync } from 'node:fs';

import {
  fastifyStaticDefaultRender,
  registerFastifyGlobalPlugins,
} from '@repo/fastify';
import Fastify from 'fastify';

import { ROOT } from './configs/env.js';
import { DIRS } from './configs/dirs.js';
import { registerRoutes } from './router/register/index.js';
import type { TaskStore } from './store/tasks.js';
import { startWorker } from './hooks/customer-content/worker.js';
import { startLoginSessionWorker } from './hooks/channel-login/session.js';

export function buildApp(options: { store: TaskStore; runner?: boolean }) {
  mkdirSync(DIRS.STATIC, { recursive: true });

  const app = Fastify({
    trustProxy: true,
    routerOptions: {
      ignoreTrailingSlash: true,
    },
    logger: {
      level: 'error',
    },
    /** 限制 body 大小 50M */
    bodyLimit: 2 ** 20 * 50,
  });

  registerFastifyGlobalPlugins({
    instance: app,
    plugins: {
      cookie: { secret: ROOT.authorization.jwt_secret },
      cors: {
        origin: ROOT.MEDO_PROD ? [] : true,
        methods: ['GET', 'POST', 'OPTIONS'],
        credentials: true,
      },
      multipart: {},
      formbody: {},
      static: ROOT.MEDO_PROD
        ? []
        : [
            {
              index: false,
              list: { format: 'html', render: fastifyStaticDefaultRender },
              root: DIRS.STATIC,
              prefix: '/static/',
            },
          ],
    },
  });

  registerRoutes(app, options.store);

  const stopWorker = options.runner ? startWorker(options.store) : () => {};
  const stopLoginSessions = startLoginSessionWorker(options.store);
  app.addHook('onClose', async () => {
    stopWorker();
    stopLoginSessions();
    await options.store.close();
  });

  return app;
}
