import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';

import { dataDir } from '@/configs/dirs.js';
import { ApiError } from '@/configs/error.js';

export const uploadsDir = join(dataDir, 'uploads');

/** 允许上传的文件扩展名 */
const ALLOWED_EXTS = new Set(['.docx', '.doc', '.pdf']);

/**
 * 保存上传文件到 data/uploads/<upload_id><ext>，同时写一个 .path 索引文件。
 * 返回 upload_id 和文件路径，供 task.enqueue 写入任务文件后交给 DeepSeek 读取。
 */
export function saveUpload(
  filename: string,
  buffer: Buffer,
): { upload_id: string; file_path: string } {
  const ext = extname(filename).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    throw new ApiError('只支持 .docx、.doc 或 .pdf 文件');
  }
  if (buffer.length === 0) throw new ApiError('文件为空');
  if (buffer.length > 50 * 1024 * 1024) throw new ApiError('文件不能超过 50MB');

  mkdirSync(uploadsDir, { recursive: true });
  const upload_id = randomUUID();
  const file_path = join(uploadsDir, `${upload_id}${ext}`);
  writeFileSync(file_path, buffer);
  // 索引：upload_id → 实际路径
  writeFileSync(join(uploadsDir, `${upload_id}.path`), file_path, 'utf8');
  return { upload_id, file_path };
}

/** upload_id → 文件路径。找不到则 throw ApiError。 */
export function resolveUpload(upload_id: string): string {
  const indexPath = join(uploadsDir, `${upload_id}.path`);
  if (!existsSync(indexPath)) throw new ApiError('upload_id 不存在或已过期');
  const file_path = readFileSync(indexPath, 'utf8').trim();
  if (!existsSync(file_path)) throw new ApiError('上传文件已被清理');
  return file_path;
}
