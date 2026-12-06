import { qrImageBase64 } from '@/hooks/channel-login/check.js';

import type { ExportAccount } from '@repo/types';
import type { TaskStore } from '@/store/tasks.js';

/**
 * export.accounts：登录、账号状态给 CMC-AI。
 * 二维码只在 login_block = qr 时随账号导出（Base64 PNG）。
 * 不含密码、验证码、Cookie、调试端口和进程号。
 */
export async function exportAccounts(store: TaskStore) {
  const list = await store.exportAccounts();
  const filled: ExportAccount[] = list.map((row) => ({
    ...row,
    qr_image: row.login_block === 'qr' ? qrImageBase64(row.account_id) : null,
  }));
  return { list: filled };
}

/** export.tasks：任务执行记录给 CMC-AI 对账。 */
export async function exportTasks(store: TaskStore) {
  const list = await store.exportTasks();
  return { list };
}
