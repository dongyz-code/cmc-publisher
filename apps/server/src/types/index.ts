import type { AppLocale, PublishAction } from '@repo/types';
import type { TaskStore } from '@/store/tasks.js';

export type * from '@repo/types';

/** 类型扩展 */
declare module 'fastify' {
  interface FastifyInstance {
    /** 当前进程的发布存储。测试里每个应用一份。 */
    taskStore: TaskStore;
  }
  interface FastifyRequest {
    /** Token 解析后的结果。登录是 cookie 里的 JWT，第三方是 app-id。 */
    medoTokenPayload: TokenData;
    /** 当前请求解析后的语言 */
    medoLocale: AppLocale;
  }
}

/** Token 数据。第三方调用时 user_id 就是 app-id。 */
export type TokenData = {
  user_id: string;
  app_id?: string;
};

/** Token JWT 负载 */
export type TokenPayload = TokenData & {
  /** 签发时间（秒） */
  iat: number;
  /** 过期时间（秒） */
  exp: number;
};

/** Cookie 数据 */
export type CookieData = {
  token: string;
};

export type PublishActionBody = {
  [K in keyof PublishAction]: Pick<PublishAction, K>;
}[keyof PublishAction];

/** 路由 */
export type API = {
  prefix: '/api';
  routes: {
    '/auth': {
      '/login': {
        method: 'POST';
        req: { username: string; password: string };
        resp: { user_id: string };
      };
      '/logout': {
        method: 'POST';
        req: Record<string, never>;
        resp: 'ok';
      };
      '/verify': {
        method: 'POST';
        req: Record<string, never>;
        resp: { user_id: string; timestamp: number };
      };
    };
    '/publish-action': {
      '/': {
        method: 'POST';
        req: PublishActionBody;
        resp: unknown;
      };
    };
    '/publish-task': {
      '/': {
        method: 'POST';
        req: unknown;
        resp: unknown;
      };
    };
  };
};
