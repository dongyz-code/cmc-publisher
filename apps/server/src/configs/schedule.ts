import { join } from 'node:path';
import {
  dueLoginKeepalive,
  LOGIN_KEEPALIVE_CRON,
  maintainLoginSessions,
} from '@/hooks/channel-login/keepalive.js';
import { removeDatedDirs } from '@/lib/utils/dirs.js';
import { ROOT_SCHEDULE } from '@/lib/utils/schedule.js';
import { DIRS, TEMP_DIRS } from './dirs.js';
import { logSection } from './utils.js';

import type { TaskStore } from '@/store/tasks.js';

export { ROOT_SCHEDULE } from '@/lib/utils/schedule.js';

/** 服务初始化，需要手动执行一次 */
export async function serverInit() {
  await Promise.all([DIRS.ensure()]);
}

/** 添加定时任务 */
export function addSchedule(store: TaskStore) {
  let lastLoginKeepaliveDay = '';
  let loginKeepaliveRunning = false;

  ROOT_SCHEDULE.add({
    name: '清理临时文件夹/缓存',
    cron: '0 0 0 * * *',
    event: async () => {
      await TEMP_DIRS.removeDirs();
      await removeDatedDirs(join(DIRS.LOG, 'harness'), 14);
    },
  });
  ROOT_SCHEDULE.add({
    name: '维系账号登录',
    cron: LOGIN_KEEPALIVE_CRON,
    event: async () => {
      const day = dueLoginKeepalive(new Date(), lastLoginKeepaliveDay);
      if (!day || loginKeepaliveRunning) {
        return;
      }
      loginKeepaliveRunning = true;
      try {
        await maintainLoginSessions(store);
        lastLoginKeepaliveDay = day;
      } catch (error) {
        console.error(
          'login keepalive failed',
          error instanceof Error ? error.message : 'unknown error',
        );
      } finally {
        loginKeepaliveRunning = false;
      }
    },
  });

  logSection('SCHEDULE', ROOT_SCHEDULE.install());
}
