import { join } from 'node:path';
import { removeDatedDirs } from '@/lib/utils/dirs.js';
import { ROOT_SCHEDULE } from '@/lib/utils/schedule.js';
import { DIRS, TEMP_DIRS } from './dirs.js';
import { logSection } from './utils.js';

export { ROOT_SCHEDULE } from '@/lib/utils/schedule.js';

/** 服务初始化，需要手动执行一次 */
export async function serverInit() {
  await Promise.all([DIRS.ensure()]);
}

/** 添加定时任务 */
export function addSchedule() {
  ROOT_SCHEDULE.add({
    name: '清理临时文件夹/缓存',
    cron: '0 0 0 * * *',
    event: async () => {
      await TEMP_DIRS.removeDirs();
      await removeDatedDirs(join(DIRS.LOG, 'harness'), 14);
    },
  });

  logSection('SCHEDULE', ROOT_SCHEDULE.install());
}
