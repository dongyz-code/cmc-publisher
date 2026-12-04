/** ======= 此文件自动生成，请勿修改 ======= */
import api_auth_login_ts from '../routes/api.auth/login.js';
import api_auth_logout_ts from '../routes/api.auth/logout.js';
import api_auth_verify_ts from '../routes/api.auth/verify.js';
import api_customer_content_publish_action_ts from '../routes/api.customer-content/publish-action.js';
import api_customer_content_publish_task_ts from '../routes/api.customer-content/publish-task.js';

import type { RouteOptions } from 'fastify';

export const routesMap = {
  api: [
    api_auth_login_ts,
    api_auth_logout_ts,
    api_auth_verify_ts,
    api_customer_content_publish_action_ts,
    api_customer_content_publish_task_ts,
  ] as RouteOptions[],
  'api.auth': [
    api_auth_login_ts,
    api_auth_logout_ts,
    api_auth_verify_ts,
  ] as RouteOptions[],
  'api.customer-content': [
    api_customer_content_publish_action_ts,
    api_customer_content_publish_task_ts,
  ] as RouteOptions[],
};
