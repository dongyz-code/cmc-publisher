import { registerApi, registerAuth } from './list/api.js';

import type { FastifyInstance } from 'fastify';
import type { TaskStore } from '@/store/tasks.js';

/** 注册路由 */
export function registerRoutes(instance: FastifyInstance, store: TaskStore) {
  registerAuth(instance);
  registerApi(instance, store);
}
