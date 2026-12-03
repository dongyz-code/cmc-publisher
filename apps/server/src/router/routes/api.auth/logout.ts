import { cookieClear, routeAPIHelper } from '@/router/utils.js';

export default routeAPIHelper({
  url: '/auth/logout',
  method: 'POST',
  handler: async (_request, reply) => {
    cookieClear(reply);
    return 'ok' as const;
  },
});
