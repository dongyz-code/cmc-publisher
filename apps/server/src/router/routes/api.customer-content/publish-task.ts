import { ApiError } from '@/configs/error.js';
import { enqueueTask } from '@/hooks/customer-content/task.js';
import { saveUpload } from '@/hooks/customer-content/upload.js';
import { routeAPIHelper } from '@/router/utils.js';

import type { FastifyInstance, FastifyRequest } from 'fastify';

type MultipartField =
  | { value: string }
  | {
      toBuffer(): Promise<Buffer>;
      filename: string;
      fields: Record<string, unknown>;
    };

/**
 * POST /api/publish-task
 * multipart/form-data 一次完成上传 + 入队，CMC-AI 专用。
 *
 * 字段：
 * - file:    必填，.docx / .doc / .pdf 原文件
 * - channel: 必填，渠道名（如「搜狐」）
 * - title:   必填，文章标题
 * - brand:   选填
 * - submit:  选填，"true" 时允许真正发布，默认 false 只存草稿
 *
 * 返回 { data: { "publish-task": { task_id, upload_id, status } } }
 */
export default routeAPIHelper({
  url: '/publish-task/',
  method: 'POST',
  async handler(this: FastifyInstance, request: FastifyRequest) {
    const req = request as FastifyRequest & {
      file(): Promise<
        | {
            filename: string;
            toBuffer(): Promise<Buffer>;
            fields: Record<
              string,
              { value?: unknown } | { value?: unknown }[] | undefined
            >;
          }
        | undefined
      >;
    };

    const data = await req.file();
    if (!data) throw new ApiError('请上传文件');

    const buffer = await data.toBuffer();
    const { upload_id } = saveUpload(data.filename || 'upload', buffer);

    const field = (name: string): string => {
      const f = data.fields[name];
      if (!f) return '';
      const item = Array.isArray(f) ? f[0] : f;
      return item && 'value' in item ? String(item.value ?? '') : '';
    };

    const body = {
      request_id: field('request_id') || undefined,
      channel: field('channel'),
      title: field('title'),
      brand: field('brand') || undefined,
      submit: field('submit') === 'true',
      upload_id,
    };

    const result = await enqueueTask(this.taskStore, body, new Date());
    return { 'publish-task': { ...result, upload_id } };
  },
});
