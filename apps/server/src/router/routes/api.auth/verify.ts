import { routeAPIHelper } from '@/router/utils.js';

export default routeAPIHelper({
  url: '/auth/verify',
  method: 'POST',
  handler: async ({ medoTokenPayload }) => {
    return {
      user_id: medoTokenPayload.user_id,
      timestamp: Date.now(),
    };
  },
});
