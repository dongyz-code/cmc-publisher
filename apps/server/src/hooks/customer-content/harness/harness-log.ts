import { appendFileSync } from 'node:fs';
import { harnessLogFile } from '@/configs/dirs.js';

function clip(value: string, max = 240) {
  const line = value.replace(/\s+/gu, ' ').trim();
  if (line.length <= max) return line;
  return `${line.slice(0, max)}…(${line.length})`;
}

/** 把 Harness 的浏览器操作写到服务终端，并追加到 static/logs/harness。 */
export function createHarnessLog(
  taskId: string,
  secrets: Array<string | undefined>,
) {
  const file = harnessLogFile(taskId);
  const safeId = taskId.replace(/[^a-zA-Z0-9._-]/gu, '_').slice(0, 120);
  const started = Date.now();
  const hidden = secrets.filter((item): item is string =>
    Boolean(item && item.length >= 4),
  );
  const redact = (value: string) => {
    let text = value;
    for (const secret of hidden) text = text.replaceAll(secret, '<REDACTED>');
    return text
      .replace(
        /(Authorization\s*[:=]\s*)(?:Basic|Bearer)\s+\S+/giu,
        '$1<REDACTED>',
      )
      .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/giu, '$1<REDACTED>@');
  };
  const write = (message: string) => {
    const elapsed = ((Date.now() - started) / 1000).toFixed(1).padStart(6, ' ');
    const line = `${new Date().toISOString()} +${elapsed}s ${redact(message)}`;
    console.log(`[harness] ${safeId} ${line}`);
    try {
      appendFileSync(file, `${line}\n`);
    } catch {
      // 记日志失败不能中断发布。
    }
  };
  write(`log ${file}`);
  return { file, write };
}

export function summarizeToolInput(input: unknown) {
  if (input == null) return '';
  if (typeof input === 'string') return clip(input);
  try {
    return clip(JSON.stringify(input));
  } catch {
    return '';
  }
}
