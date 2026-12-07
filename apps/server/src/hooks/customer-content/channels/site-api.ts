import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browserArtifactDir } from '@/configs/dirs.js';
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

export function articleLinks(domains: string[], articleId: string) {
  const bases = domains
    .map((domain) => domain.trim().replace(/\/+$/u, ''))
    .filter(Boolean);
  return [...new Set(bases)].sort().map((domain) => `${domain}/article/${articleId}`);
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

function parseWikiChoice(answer: string) {
  const match = answer.match(/\{[\s\S]*\}/u);
  if (!match) throw new Error('未能从稿件确定关联疾病');
  const data = JSON.parse(match[0]) as { diseases?: unknown; content_html?: unknown };
  if (!Array.isArray(data.diseases) || data.diseases.some((item) => typeof item !== 'string')) {
    throw new Error('未能从稿件确定关联疾病');
  }
  return {
    diseases: data.diseases as string[],
    content_html: typeof data.content_html === 'string' ? data.content_html.trim() : '',
  };
}

/** 上游只给标题、品牌、HTML 或原始稿件。疾病和缺的正文由 Harness 读稿后确定。 */
async function chooseFromManuscript(task: PublishTaskInfo, diseases: Disease[]) {
  const workspace = browserArtifactDir(`wiki-${task.task_id}`);
  writeFileSync(join(workspace, 'diseases.txt'), diseases.map((item) => item.name).join('\n'), 'utf8');
  const source = task.file_path
    ? `读取原始稿件文件：${task.file_path}`
    : `HTML 正文：\n${task.content_html}\n\n纯文本正文：\n${task.content_text}`;
  const needHtml = Boolean(task.file_path) && !task.content_html.trim();
  const prompt = `不要调用浏览器。疾病库在当前目录的 diseases.txt，每行一个名称。${source}\n标题：${task.title}\n品牌：${task.brand || '未指定'}\n只从疾病库中选择本稿实际涉及的疾病，可以多选，不能发明库外名称。${needHtml ? '原稿不是 HTML。content_html 写成可写入百科的 HTML，保留段落和标题层级。' : '不要返回 content_html。'}\n只输出一个 JSON 对象，例如 {"diseases":["失眠"],"content_html":"<p>...</p>"}。`;
  const result = await spawnHarness(`wiki-${task.task_id}`, '', prompt, {
    textOnly: true,
    workspace,
    timeoutMs: 180_000,
  });
  if (!result.answer.trim()) throw new Error(result.detail || '未能从稿件确定关联疾病');
  const choice = parseWikiChoice(result.answer);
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

async function login(origin: string, username: string, password: string) {
  const result = await postJson<{ token?: string }>(origin, '/api/admin/auth/login', {
    username,
    password,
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

/** 自有站不走浏览器。保存健康百科后直接上架，并用文章 ID 拼出各已上架站点的链接。 */
export async function publishOwnedSite(
  store: TaskStore,
  task: PublishTaskInfo,
  account: PublishAccount,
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
    const chosen = await chooseFromManuscript(task, library);
    const content = task.content_html.trim() || chosen.content_html || wikiContent(task);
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
    const websites = await postJson<{ list?: { domain?: string }[] }>(
      origin,
      '/api/science/website/list',
      { status: 'publish', limit: [0, 100] },
      token,
    );
    const links = articleLinks(
      (websites.list ?? []).map((item) => item.domain ?? ''),
      articleId,
    );
    if (!links.length) return failed(`文章已上架但没有已上架站点，文章 ID ${articleId}`);
    return {
      status: 'success',
      url: links.join('\n'),
      error_message: null,
      remaining_quota: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : '自有站发布失败';
    return failed(message);
  }
}
