import { timingSafeEqual } from 'node:crypto';
import { ROOT } from '@/configs/env.js';
import {
  AppError,
  cookieSign,
  jwtSign,
  routeAPIHelper,
} from '@/router/utils.js';

function sameSecret(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export default routeAPIHelper({
  url: '/auth/login',
  method: 'POST',
  handler: async ({ body }, reply) => {
    const admin = ROOT.authorization.admin;
    const username = typeof body?.username === 'string' ? body.username : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (username !== admin.username || !sameSecret(password, admin.password)) {
      throw new AppError('auth.unauthorized', {}, '401');
    }
    cookieSign(reply, {
      token: jwtSign({ user_id: ROOT.SYS_ADMIN_USER_ID }),
    });
    return { user_id: ROOT.SYS_ADMIN_USER_ID };
  },
});
