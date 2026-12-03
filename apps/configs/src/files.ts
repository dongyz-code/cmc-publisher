/**
 * 全局上传文件约束（前后端共用）。
 *
 * - 按业务 KEY（files / chat / video / dataset）分别配置
 * - 校验传入 business 时用该业务白名单与上限；未传则用并集（仅排查）
 * - 下载展示名以 `files_meta.name` 后缀为准，此处不维护 MIME
 */

/** 文档类默认上限 */
export const FILE_MAX_BYTES = 50 * 1024 * 1024;
export const FILE_MAX_MB = FILE_MAX_BYTES / (1024 * 1024);

/** 视频默认上限（2GB） */
export const VIDEO_FILE_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** 数据集 ZIP 默认上限（2GB） */
export const DATASET_FILE_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export const FILE_TYPE_GROUPS = {
  text: { label: 'TXT', exts: ['.txt'] },
  markdown: { label: 'MD', exts: ['.md', '.markdown'] },
  pdf: { label: 'PDF', exts: ['.pdf'] },
  word: { label: 'Word', exts: ['.doc', '.docx'] },
  pptx: { label: 'PPTX', exts: ['.ppt', '.pptx'] },
  image: { label: 'Image', exts: ['.png', '.jpg', '.jpeg'] },
  video: {
    label: 'Video',
    exts: ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'],
  },
  zip: { label: 'ZIP', exts: ['.zip'] },
} as const;

export type FileTypeGroupId = keyof typeof FILE_TYPE_GROUPS;

export type FileBusinessId = 'files' | 'chat' | 'video' | 'dataset';

type FileBusinessConfig = {
  groupIds: readonly FileTypeGroupId[];
  maxBytes: number;
  /** 单次消息附件上限（仅 chat） */
  maxCountPerMessage?: number;
};

const DOC_IMAGE_GROUPS = [
  'text',
  'markdown',
  'pdf',
  'word',
  'pptx',
  'image',
] as const satisfies readonly FileTypeGroupId[];

/** 各业务上传约束 */
export const FILE_BUSINESS = {
  files: {
    groupIds: DOC_IMAGE_GROUPS,
    maxBytes: FILE_MAX_BYTES,
  },
  chat: {
    groupIds: DOC_IMAGE_GROUPS,
    maxBytes: FILE_MAX_BYTES,
    maxCountPerMessage: 3,
  },
  video: {
    groupIds: ['video'] as const,
    maxBytes: VIDEO_FILE_MAX_BYTES,
  },
  dataset: {
    groupIds: ['zip'] as const,
    maxBytes: DATASET_FILE_MAX_BYTES,
  },
} as const satisfies Record<FileBusinessId, FileBusinessConfig>;

function groupsOf(business: FileBusinessId) {
  return FILE_BUSINESS[business].groupIds.map((id) => FILE_TYPE_GROUPS[id]);
}

function extsOf(business: FileBusinessId) {
  return new Set(
    groupsOf(business).flatMap((group) => [...group.exts] as string[]),
  );
}

/** 全部业务后缀并集（排查用） */
const ALL_EXTS = new Set<string>(
  (Object.keys(FILE_BUSINESS) as FileBusinessId[]).flatMap((id) => [
    ...extsOf(id),
  ]),
);

export function fileBusinessAccept(business: FileBusinessId) {
  return [...extsOf(business)].join(',');
}

export function fileBusinessTypeLabels(business: FileBusinessId) {
  return groupsOf(business)
    .map((group) => group.label)
    .join(' / ');
}

export function fileBusinessMaxBytes(business: FileBusinessId) {
  return FILE_BUSINESS[business].maxBytes;
}

export function fileBusinessMaxMb(business: FileBusinessId) {
  return FILE_BUSINESS[business].maxBytes / (1024 * 1024);
}

/** 默认：文件库入口（兼容旧导出名） */
export const FILE_UPLOAD_ACCEPT = fileBusinessAccept('files');
export const FILE_UPLOAD_TYPE_LABELS = fileBusinessTypeLabels('files');

function extOf(filename: string) {
  if (!filename) {
    return null;
  }
  const idx = filename.lastIndexOf('.');
  if (idx < 0) {
    return null;
  }
  return filename.slice(idx).toLowerCase();
}

/** 按文件名后缀归入 FILE_TYPE_GROUPS；无法识别则 null */
export function fileTypeGroupOf(filename: string): FileTypeGroupId | null {
  const ext = extOf(filename);
  if (!ext) {
    return null;
  }
  for (const id of Object.keys(FILE_TYPE_GROUPS) as FileTypeGroupId[]) {
    if ((FILE_TYPE_GROUPS[id].exts as readonly string[]).includes(ext)) {
      return id;
    }
  }
  return null;
}

/** 文件名后缀是否允许（可指定业务） */
export function isFileUploadAllowed(
  filename: string,
  business?: FileBusinessId,
) {
  const ext = extOf(filename);
  if (!ext) {
    return false;
  }
  if (business) {
    return extsOf(business).has(ext);
  }
  return ALL_EXTS.has(ext);
}

export type FileUploadAssertResult =
  { ok: true } | { ok: false; reason: 'type' | 'size'; empty: true };

/** 校验类型与大小 */
export function assertFileUpload(opts: {
  business: FileBusinessId;
  name: string;
  size: number;
}): { ok: true } | { ok: false; reason: 'type' | 'size' } {
  if (!isFileUploadAllowed(opts.name, opts.business)) {
    return { ok: false, reason: 'type' };
  }
  const max = fileBusinessMaxBytes(opts.business);
  if (!Number.isFinite(opts.size) || opts.size <= 0 || opts.size > max) {
    return { ok: false, reason: 'size' };
  }
  return { ok: true };
}
