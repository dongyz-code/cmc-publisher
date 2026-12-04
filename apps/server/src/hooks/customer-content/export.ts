import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DIRS } from '@/configs/dirs.js';

import type { TaskStore } from '@/store/tasks.js';
import type { ExportAccount } from '@repo/types';

/**
 * export.accounts：登录、账号状态给 CMC-AI。
 * 二维码只在 login_block = qr 时随账号导出（Base64 PNG）。
 * 不含密码、验证码、Cookie、调试端口和进程号。
 */
export async function exportAccounts(store: TaskStore) {
  const list = await store.exportAccounts();
  const filled: ExportAccount[] = list.map((row) => ({
    ...row,
    qr_image: row.login_block === 'qr' ? readQrImage(row.account_id) : null,
  }));
  return { list: filled };
}

/** export.tasks：任务执行记录给 CMC-AI 对账。 */
export async function exportTasks(store: TaskStore) {
  const list = await store.exportTasks();
  return { list };
}

function readQrImage(accountId: string): string | null {
  const p = join(DIRS.TEMP, `qr-${accountId}.png`);
  try {
    if (existsSync(p)) return readFileSync(p).toString('base64');
  } catch {
    // ignore
  }
  return null;
}
