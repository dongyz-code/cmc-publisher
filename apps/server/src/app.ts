import { registerFastifyGlobalPlugins } from '@repo/fastify';
import Fastify from 'fastify';

import { ApiError, DEFAULT_ERROR_CODE } from './errors.js';
import { handlePublishAction } from './router/publish-action.js';
import type { TaskStore } from './store/tasks.js';
import { startWorker } from './worker.js';

function headerValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export function buildApp(options: { store: TaskStore; runner?: boolean }) {
  const app = Fastify({
    bodyLimit: 10 * 1024 * 1024,
    logger: false,
  });

  registerFastifyGlobalPlugins({
    instance: app,
    plugins: {
      cors: {
        origin: true,
        methods: ['GET', 'POST', 'OPTIONS'],
        credentials: true,
      },
    },
  });

  app.addHook('preSerialization', async (_request, _reply, payload) => {
    return { data: payload };
  });

  app.setErrorHandler((error, _request, reply) => {
    const code = error instanceof ApiError ? error.code : DEFAULT_ERROR_CODE;
    const msg = error instanceof Error ? error.message : '服务异常';
    reply
      .status(200)
      .type('application/json; charset=utf-8')
      .send(JSON.stringify({ error: { code, msg } }));
  });

  app.post('/api/publish-action', async (request) => {
    return handlePublishAction(
      request.body,
      {
        now: new Date(),
        ip: request.ip,
        operator: '',
        nickname: '',
        userAgent: headerValue(request.headers['user-agent']),
      },
      options.store,
    );
  });

  const stop = options.runner ? startWorker(options.store) : () => {};
  app.addHook('onClose', async () => {
    stop();
    options.store.close();
  });

  return app;
}
