import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyFormbody from '@fastify/formbody';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';

import type { FastifyCookieOptions } from '@fastify/cookie';
import type { FastifyCorsOptions } from '@fastify/cors';
import type { FastifyFormbodyOptions } from '@fastify/formbody';
import type { FastifyMultipartOptions } from '@fastify/multipart';
import type { FastifyStaticOptions } from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** 注册 fastify 全局插件 */
export function registerFastifyGlobalPlugins({
  instance,
  plugins,
}: {
  instance: FastifyInstance;
  plugins: {
    /** https://github.com/fastify/fastify-cookie */
    cookie?: FastifyCookieOptions;
    /** https://github.com/fastify/fastify-cors */
    cors?: FastifyCorsOptions;
    /** https://github.com/fastify/fastify-multipart */
    multipart?: FastifyMultipartOptions;
    /** https://github.com/fastify/fastify-formbody */
    formbody?: FastifyFormbodyOptions;
    /** https://github.com/fastify/fastify-static */
    static?: FastifyStaticOptions | FastifyStaticOptions[];
  };
}) {
  if (plugins.cookie) {
    instance.register(fastifyCookie, plugins.cookie);
  }
  if (plugins.cors) {
    instance.register(fastifyCors, plugins.cors);
  }
  if (plugins.multipart) {
    instance.register(fastifyMultipart, plugins.multipart);
  }
  if (plugins.formbody) {
    instance.register(fastifyFormbody, plugins.formbody);
  }
  if (plugins.static) {
    const list = Array.isArray(plugins.static)
      ? plugins.static
      : [plugins.static];
    list.forEach((opt) => {
      instance.register(fastifyStatic, opt);
    });
  }
}
