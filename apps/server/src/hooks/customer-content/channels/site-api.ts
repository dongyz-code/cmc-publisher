import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browserArtifactDir, resultsDir } from '@/configs/dirs.js';
import { taskTimeoutMs } from '@/configs/static.js';
import { LOGIN_REQUIRED } from '@/hooks/channel-login/phrase.js';
import { spawnHarness } from '@/hooks/customer-content/harness/run-task.js';

import type { PublishAccount, PublishTaskInfo } from '@repo/types';
import type { TaskResult, TaskStore } from '@/store/tasks.js';

const COLUMN = '深度科普';
const DEFAULT_AUTHOR = '脉智爱健康';

type Disease = { id: string; name: string };

type WikiRow = {
  id: string;
  title: string;
  status?: string;
};

/** 接口根地址取登录页的源站，不使用查询参数里的 token。 */
export function siteApiOrigin(loginUrl: string) {
  let url: URL;
  try {
    url = new URL(loginUrl);
  } catch {
    throw new Error('自有站登录地址无效');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('自有站登录地址必须是 HTTP(S) 地址');
  }
  return url.origin;
}

/** 内容资产库固定收这 7 个站点，顺序与站点名称对应。 */
const OWNED_SITE_ORIGINS = [
  'https://www.aihealthily.com',
  'https://www.aihealthily.cn',
  'https://www.aihealthiness.cn',
  'https://www.aijiankangcn.com',
  'https://www.ai-jiankang.com',
  'https://www.aihealthiness.com',
  'https://www.aihealthcn.cn',
] as const;

export function ownedSiteLinks(articleId: string) {
  return OWNED_SITE_ORIGINS.map((origin) => `${origin}/article/${articleId}`);
}

export function wikiAbstract(html: string, summary: string | null) {
  const given = summary?.trim();
  if (given) return given.slice(0, 200);
  return html
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 200);
}

export function wikiContent(task: Pick<PublishTaskInfo, 'content_html' | 'content_text' | 'file_path'>) {
  const html = task.content_html.trim();
  if (html) return html;
  if (task.file_path) throw new Error('未能从稿件得到正文');
  const text = task.content_text.trim();
  if (!text) throw new Error('未能从稿件得到正文');
  return text
    .split(/\n+/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
}

function parseWikiChoice(raw: string) {
  const text = raw.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, '');
  let data: { diseases?: unknown; content_html?: unknown };
  try {
    data = JSON.parse(text) as { diseases?: unknown; content_html?: unknown };
  } catch {
    throw new Error('稿件选择不是合法 JSON');
  }
  if (!Array.isArray(data.diseases) || data.diseases.some((item) => typeof item !== 'string' || !item.trim() || item.includes('...'))) {
    throw new Error('未能从稿件确定关联疾病');
  }
  const contentHtml = typeof data.content_html === 'string' ? data.content_html.trim() : '';
  if (contentHtml.includes('...')) throw new Error('稿件正文被省略，不是合法 JSON');
  return {
    diseases: (data.diseases as string[]).map((item) => item.trim()),
    content_html: contentHtml,
  };
}

/** 上游只给标题、品牌、HTML 或原始稿件。疾病和缺的正文由与其他渠道相同的 Harness 读稿后确定。 */
async function chooseFromManuscript(task: PublishTaskInfo, diseases: Disease[], endpoint: string) {
  const workspace = browserArtifactDir(`wiki-${task.task_id}`);
  mkdirSync(resultsDir, { recursive: true });
  const choicePath = join(resultsDir, `wiki-${task.task_id}.json`);
  rmSync(choicePath, { force: true });
  writeFileSync(join(workspace, 'diseases.txt'), diseases.map((item) => item.name).join('\n'), 'utf8');
  const source = task.file_path
    ? `读取原始稿件文件：${task.file_path}`
    : `HTML 正文：\n${task.content_html}\n\n纯文本正文：\n${task.content_text}`;
  const needHtml = Boolean(task.file_path) && !task.content_html.trim();
  const fields = needHtml
    ? 'JSON 只有 diseases 和 content_html 两个键。content_html 只由 p 标签组成，原稿一段对应一个 p，文字照录。'
    : 'JSON 只有 diseases 一个键，不要写 content_html。';
  const sample = needHtml
    ? '{"diseases":["失眠"],"content_html":"<p>原稿第一段。</p><p>原稿第二段。</p>"}'
    : '{"diseases":["失眠"]}';
  const prompt = `这篇稿与发布到其他渠道时是同一份原始文件。先加载 office 技能。PDF 用 office_render 阅读每一页。Word 用 office_convert 转成 txt 后按段落读取。不要在浏览器里打开本地文件，不要用命令行抽取，不要搜索网页，不要读发布服务的源码。
疾病库在当前目录的 diseases.txt，每行一个名称。${source}
标题：${task.title}
品牌：${task.brand || '未指定'}
只选择原稿正文里写出的疾病库名称，可以多选。原稿没有写出的名称不要选，不要根据标题或正文推测。
不要操作已经打开的后台页面，不要在页面里保存或发布。
${fields}
不要使用 h1、h2 或其他标题标签，不要改写，不要补充原稿没有的句子，不要把段内词语拆成标题。
只把一个合法 JSON 对象写到 ${choicePath}。不要 Markdown，不要省略号。下面只说明 JSON 形状，疾病名和段落换成本稿原文：
${sample}
写完后立即结束。`;
  const result = await spawnHarness(`wiki-${task.task_id}`, endpoint, prompt, {
    workspace,
    timeoutMs: taskTimeoutMs,
    timeoutMessage: '读稿超时，请重试',
  });
  if (!existsSync(choicePath)) throw new Error(result.detail || '未能从稿件确定关联疾病');
  const choice = parseWikiChoice(readFileSync(choicePath, 'utf8'));
  if (needHtml && !choice.content_html) throw new Error('未能从稿件得到正文');
  return choice;
}

/** 名称必须来自疾病库。 */
export function wikiDiseaseIds(names: string[], diseases: Disease[]) {
  const byName = new Map(diseases.map((item) => [item.name, item.id]));
  const chosen = [...new Set(names.map((item) => item.trim()).filter(Boolean))];
  if (!chosen.length) throw new Error('未能从稿件确定关联疾病');
  const missing = chosen.filter((name) => !byName.has(name));
  if (missing.length) throw new Error(`关联疾病不在疾病库：${missing.join('、')}`);
  return chosen.map((name) => byName.get(name)!);
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** 百科编辑器把 h1、h2 画成红色删除线。正文只保留段落。 */
export function editorParagraphs(html: string) {
  return html.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/giu, '<p>$1</p>');
}

type Envelope<T> = {
  data?: T;
  error?: { code?: string; msg?: string };
};

async function postJson<T>(origin: string, path: string, body: unknown, token?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, origin), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { token } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('自有站接口无法连接');
  }
  let payload: Envelope<T> | T;
  try {
    payload = await response.json() as Envelope<T> | T;
  } catch {
    throw new Error('自有站接口返回无法解析');
  }
  if (payload && typeof payload === 'object' && 'error' in payload && payload.error) {
    const code = payload.error.code ?? '';
    if (code === '401' || code === '403') throw new Error(LOGIN_REQUIRED);
    throw new Error(payload.error.msg || '自有站接口失败');
  }
  if (payload && typeof payload === 'object' && 'data' in payload && payload.data) {
    return payload.data;
  }
  return payload as T;
}

/** 后台登录页提交的是 sha256(用户名 + 密码)，不是明文。 */
async function login(origin: string, username: string, password: string) {
  const result = await postJson<{ token?: string }>(origin, '/api/admin/auth/login', {
    username,
    password: createHash('sha256').update(`${username}${password}`).digest('hex'),
  });
  if (!result.token) throw new Error(LOGIN_REQUIRED);
  return result.token;
}

async function listExact(origin: string, token: string, title: string) {
  const result = await postJson<{ list?: WikiRow[] }>(origin, '/api/science/wiki/list', {
    keyword: title,
    limit: [0, 200],
  }, token);
  return (result.list ?? []).filter((item) => item.title === title);
}

/** 自有站不走浏览器。保存健康百科后直接上架，并用文章 ID 拼出 7 个固定站点链接。 */
export async function publishOwnedSite(
  store: TaskStore,
  task: PublishTaskInfo,
  account: PublishAccount,
  endpoint: string,
): Promise<TaskResult> {
  const failed = (error_message: string): TaskResult => ({
    status: 'failed',
    url: null,
    error_message,
    remaining_quota: null,
  });
  try {
    const credentials = await store.getAccountCredentials(account.account_id);
    const loginUrl = credentials?.login_url || account.login_url;
    const username = credentials?.login_name?.trim();
    const password = credentials?.password;
    if (!loginUrl || !username || !password) return failed(LOGIN_REQUIRED);
    const origin = siteApiOrigin(loginUrl);
    const token = await login(origin, username, password);
    const existing = await listExact(origin, token, task.title);
    if (existing.length) return failed('同标题已存在');

    const diseases = await postJson<{ picklist?: { disease?: Disease[] } }>(
      origin,
      '/api/science/disease/options',
      { picklist: ['disease'] },
      token,
    );
    const library = diseases.picklist?.disease ?? [];
    const chosen = await chooseFromManuscript(task, library, endpoint);
    const content = editorParagraphs(
      task.content_html.trim() || chosen.content_html || wikiContent(task),
    );
    await postJson(origin, '/api/science/wiki/options', {
      add: {
        title: task.title,
        notes: '',
        channel: COLUMN,
        diseases: wikiDiseaseIds(chosen.diseases, library),
        author: DEFAULT_AUTHOR,
        abstract: wikiAbstract(content, task.summary),
        content,
      },
    }, token);

    const created = (await listExact(origin, token, task.title))
      .filter((item) => !existing.some((before) => before.id === item.id));
    if (created.length !== 1) return failed('新增后未能按标题定位文章');
    const articleId = created[0].id;
    if (!task.submit) {
      return { status: 'success', url: '', error_message: null, remaining_quota: null };
    }

    await postJson(origin, '/api/science/wiki/options', {
      publish: { ids: [articleId] },
    }, token);
    return {
      status: 'success',
      url: ownedSiteLinks(articleId).join('\n'),
      error_message: null,
      remaining_quota: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : '自有站发布失败';
    return failed(message);
  }
}
