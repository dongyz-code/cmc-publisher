import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, harnessRunDir, stageManuscript } from '@/configs/dirs.js';
import { taskTimeoutMs } from '@/configs/static.js';
import { LOGIN_REQUIRED } from '@/hooks/channel-login/phrase.js';
import { onlineTitleRules } from '@/hooks/customer-content/channels/prompt.js';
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

export type SitePublishDeps = {
  runHarness?: typeof spawnHarness;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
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

export function wikiContent(
  task: Pick<PublishTaskInfo, 'content_html' | 'content_text' | 'file_path'>,
) {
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

function parseChoiceJson(raw: string) {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/u, '')
    .replace(/\s*```$/u, '');
  try {
    return JSON.parse(text) as {
      title?: unknown;
      diseases?: unknown;
      content_html?: unknown;
    };
  } catch {
    throw new Error('稿件选择不是合法 JSON');
  }
}

function parseOwnedTitle(data: { title?: unknown }) {
  if (
    typeof data.title !== 'string' ||
    !data.title.trim() ||
    data.title.includes('...')
  ) {
    throw new Error('未能从稿件确定线上标题');
  }
  return data.title.trim();
}

function parseWikiChoice(raw: string) {
  const data = parseChoiceJson(raw);
  if (
    !Array.isArray(data.diseases) ||
    data.diseases.some(
      (item) =>
        typeof item !== 'string' || !item.trim() || item.includes('...'),
    )
  ) {
    throw new Error('未能从稿件确定关联疾病');
  }
  const contentHtml =
    typeof data.content_html === 'string' ? data.content_html.trim() : '';
  if (contentHtml.includes('...'))
    throw new Error('稿件正文被省略，不是合法 JSON');
  return {
    title: parseOwnedTitle(data),
    diseases: (data.diseases as string[]).map((item) => item.trim()),
    content_html: contentHtml,
  };
}

function manuscriptDiseaseNames(task: PublishTaskInfo, diseases: Disease[]) {
  const text = `${task.content_html}\n${task.content_text}`
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&nbsp;|&#160;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/\s+/gu, ' ');
  const names = diseases
    .map((disease) => disease.name)
    .filter((name) => name && text.includes(name))
    .sort((left, right) => right.length - left.length);
  const matched: string[] = [];
  for (let index = 0; index < text.length;) {
    const name = names.find((candidate) => text.startsWith(candidate, index));
    if (name) {
      matched.push(name);
      index += name.length;
    } else {
      index += 1;
    }
  }
  return [...new Set(matched)];
}

/** 已有正文时只请 AI 整理线上标题，疾病仍按正文匹配。 */
async function readOwnedTitle(
  task: PublishTaskInfo,
  deps: SitePublishDeps,
  workspace: string,
) {
  const choicePath = join(workspace, 'choice.json');
  rmSync(choicePath, { force: true });
  const prompt = `${onlineTitleRules}
登记标题：${task.title}
品牌：${task.brand || '未指定'}
HTML 正文：
${task.content_html}

纯文本正文：
${task.content_text}
不要操作已经打开的后台页面，不要在页面里保存或发布。
只把一个合法 JSON 对象写到当前工作目录的 choice.json，只有 title 一个键。title 是整理后的 onlineTitle。不要 Markdown，不要省略号。
{"title":"原稿标题"}
写完后立即结束。`;
  const result = await (deps.runHarness ?? spawnHarness)(
    `wiki-${task.task_id}`,
    '',
    prompt,
    {
      workspace,
      textOnly: true,
      timeoutMs: taskTimeoutMs,
      timeoutMessage: '读稿超时，请重试',
    },
  );
  let raw = '';
  try {
    raw = readFileSync(choicePath, 'utf8');
  } catch {
    throw new Error(result.detail || '未能从稿件确定线上标题');
  }
  return parseOwnedTitle(parseChoiceJson(raw));
}

/** 上游只给标题、品牌、HTML 或原始稿件。疾病、线上标题和缺的正文由与其他渠道相同的规则读稿后确定。 */
async function chooseFromManuscript(
  task: PublishTaskInfo,
  diseases: Disease[],
  deps: SitePublishDeps,
) {
  // 缓存只包含稿件整理结果，不包含认证信息；任务、稿件或疾病库变化时失效。
  const cacheDir = join(dataDir, 'prepared');
  const cachePath = join(cacheDir, `wiki-${task.task_id}.json`);
  const fingerprint = createHash('sha256')
    .update('wiki-title-v1')
    .update(
      JSON.stringify([
        task.title,
        task.brand,
        task.content_html,
        task.content_text,
        diseases,
      ]),
    )
    .update(task.file_path ? readFileSync(task.file_path) : '')
    .digest('hex');
  try {
    const cached = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (cached.fingerprint === fingerprint) {
      const choice = parseWikiChoice(JSON.stringify(cached.choice));
      if (
        (!task.file_path || task.content_html.trim() || choice.content_html) &&
        wikiDiseaseIds(choice.diseases, diseases).length
      )
        return choice;
    }
  } catch {
    // 缓存缺失、损坏或不再匹配时重新读稿。
  }
  const workspace = harnessRunDir(`wiki-${task.task_id}`);
  if (
    !task.file_path &&
    (task.content_html.trim() || task.content_text.trim())
  ) {
    const names = manuscriptDiseaseNames(task, diseases);
    if (!names.length) throw new Error('未能从稿件确定关联疾病');
    const title = await readOwnedTitle(task, deps, workspace);
    const choice = { title, diseases: names, content_html: '' };
    try {
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(cachePath, JSON.stringify({ fingerprint, choice }), 'utf8');
    } catch {
      console.error('cache prepared manuscript failed', task.task_id);
    }
    return choice;
  }
  const choicePath = join(workspace, 'choice.json');
  rmSync(choicePath, { force: true });
  writeFileSync(
    join(workspace, 'diseases.txt'),
    diseases.map((item) => item.name).join('\n'),
    'utf8',
  );
  let manuscriptName = '';
  if (task.file_path) {
    manuscriptName = stageManuscript(workspace, task.file_path);
  }
  let source = `HTML 正文：\n${task.content_html}\n\n纯文本正文：\n${task.content_text}`;
  if (manuscriptName) {
    source = `读取当前工作目录的 ${manuscriptName}。`;
  }
  const needHtml = Boolean(task.file_path) && !task.content_html.trim();
  const fields = needHtml
    ? 'JSON 有 title、diseases、content_html 三个键。title 是整理后的 onlineTitle。content_html 保留原稿正文的标题层级和排版：原稿中的标题使用对应层级的 h1-h6，普通段落使用 p；保留加粗、斜体、列表和表格等原有结构，文字照录。'
    : 'JSON 有 title 和 diseases 两个键。title 是整理后的 onlineTitle。不要写 content_html。';
  const sample = needHtml
    ? '{"title":"原稿标题","diseases":["失眠"],"content_html":"<h2>原稿小标题</h2><p>原稿第一段。</p><h3>原稿下级标题</h3><p>原稿第二段。</p>"}'
    : '{"title":"原稿标题","diseases":["失眠"]}';
  const prompt = `这篇稿与发布到其他渠道时是同一份原始文件。先加载 office 技能。PDF 用 office_render 阅读每一页的文字和排版。Word 用 office_convert 转成 txt 后按段落读取，再用 office_render 核对原稿的标题层级和排版，不能只依据纯文本抹平标题样式。不要在浏览器里打开本地文件，不要用命令行抽取，不要搜索网页，不要读发布服务的源码。
${onlineTitleRules}
疾病库在当前目录的 diseases.txt，每行一个名称。${source}
登记标题：${task.title}
品牌：${task.brand || '未指定'}
只选择原稿正文里写出的疾病库名称，可以多选。原稿没有写出的名称不要选，不要根据标题或正文推测。
不要操作已经打开的后台页面，不要在页面里保存或发布。
${fields}
标题层级和样式以原稿为准，不要把原稿标题降为普通段落，不要改写，不要补充原稿没有的句子，不要把段内词语拆成标题。示例中的标题标签只说明结构，原稿没有标题就不要新增标题。
只把一个合法 JSON 对象写到当前工作目录的 choice.json。只读写当前工作目录里的文件。不要 Markdown，不要省略号。下面只说明 JSON 形状，疾病名和段落换成本稿原文：
${sample}
写完后立即结束。`;
  const result = await (deps.runHarness ?? spawnHarness)(
    `wiki-${task.task_id}`,
    '',
    prompt,
    {
      workspace,
      textOnly: true,
      timeoutMs: taskTimeoutMs,
      timeoutMessage: '读稿超时，请重试',
    },
  );
  let raw = '';
  try {
    raw = readFileSync(choicePath, 'utf8');
  } catch {
    throw new Error(result.detail || '未能从稿件确定关联疾病');
  }
  const choice = parseWikiChoice(raw);
  if (needHtml && !choice.content_html) throw new Error('未能从稿件得到正文');
  wikiDiseaseIds(choice.diseases, diseases);
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cachePath, JSON.stringify({ fingerprint, choice }), 'utf8');
  } catch {
    console.error('cache prepared manuscript failed', task.task_id);
  }
  return choice;
}

/** 名称必须来自疾病库。 */
export function wikiDiseaseIds(names: string[], diseases: Disease[]) {
  const byName = new Map(diseases.map((item) => [item.name, item.id]));
  const chosen = [...new Set(names.map((item) => item.trim()).filter(Boolean))];
  if (!chosen.length) throw new Error('未能从稿件确定关联疾病');
  const missing = chosen.filter((name) => !byName.has(name));
  if (missing.length)
    throw new Error(`关联疾病不在疾病库：${missing.join('、')}`);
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

class SiteRequestError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

async function postJson<T>(
  deps: SitePublishDeps,
  origin: string,
  path: string,
  body: unknown,
  token?: string,
  readOnly = false,
): Promise<T> {
  // 只读查询允许恢复一次。新增、上架及认证均只发送一次，防止超时后重复提交。
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await (deps.fetch ?? fetch)(new URL(path, origin), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { token } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(deps.requestTimeoutMs ?? 30_000),
      });
      if (response.status === 401 || response.status === 403)
        throw new SiteRequestError(LOGIN_REQUIRED);
      if (!response.ok) {
        throw new SiteRequestError(
          `自有站接口 HTTP ${response.status}`,
          response.status === 429 || response.status >= 500,
        );
      }
      let payload: Envelope<T> | T;
      try {
        payload = (await response.json()) as Envelope<T> | T;
      } catch {
        throw new SiteRequestError('自有站接口返回无法解析', true);
      }
      if (
        payload &&
        typeof payload === 'object' &&
        'error' in payload &&
        payload.error
      ) {
        const code = String(payload.error.code ?? '');
        if (code === '401' || code === '403')
          throw new SiteRequestError(LOGIN_REQUIRED);
        throw new SiteRequestError(payload.error.msg || '自有站接口失败');
      }
      if (
        payload &&
        typeof payload === 'object' &&
        'data' in payload &&
        payload.data != null
      ) {
        return payload.data;
      }
      return payload as T;
    } catch (error) {
      const failure =
        error instanceof SiteRequestError
          ? error
          : new SiteRequestError('自有站接口无法连接或请求超时', true);
      if (!readOnly || attempt >= 1 || !failure.retryable) throw failure;
    }
  }
}

/** 后台登录页提交的是 sha256(用户名 + 密码)，不是明文。 */
async function login(
  deps: SitePublishDeps,
  origin: string,
  username: string,
  password: string,
) {
  const result = await postJson<{ token?: string }>(
    deps,
    origin,
    '/api/admin/auth/login',
    {
      username,
      password: createHash('sha256')
        .update(`${username}${password}`)
        .digest('hex'),
    },
  );
  if (!result.token) throw new Error(LOGIN_REQUIRED);
  return result.token;
}

type OwnedReader = <T>(path: string, body: unknown) => Promise<T>;

export type OwnedSiteConnection =
  | { ok: false; message: string }
  | { ok: true; username: string; read: OwnedReader; write: OwnedReader };

/** 用账号里保存的密码登录。密码被拒绝时返回说明；网络失败继续抛出，不改登录状态。 */
export async function connectOwnedSite(
  store: Pick<TaskStore, 'getAccountCredentials'>,
  account: Pick<PublishAccount, 'account_id' | 'login_url'>,
  deps: SitePublishDeps = {},
): Promise<OwnedSiteConnection> {
  const credentials = await store.getAccountCredentials(account.account_id);
  const loginUrl = credentials?.login_url || account.login_url;
  const username = credentials?.login_name?.trim();
  const password = credentials?.password;
  if (!loginUrl || !username || !password) {
    return {
      ok: false,
      message: '请先在账号设置中配置登录名、密码和登录地址',
    };
  }
  let origin = '';
  try {
    origin = siteApiOrigin(loginUrl);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : '自有站登录地址无效';
    return { ok: false, message };
  }
  let token = '';
  try {
    token = await login(deps, origin, username, password);
  } catch (error) {
    const message = error instanceof Error ? error.message : '自有站登录失败';
    if (message === LOGIN_REQUIRED) {
      return { ok: false, message: '账号或密码不正确，请编辑账号凭证' };
    }
    throw error instanceof Error ? error : new Error(message);
  }
  let current = token;
  let refreshed = false;
  const send = async <T>(
    path: string,
    body: unknown,
    readOnly: boolean,
  ): Promise<T> => {
    try {
      return await postJson<T>(deps, origin, path, body, current, readOnly);
    } catch (error) {
      const rejected =
        error instanceof SiteRequestError && error.message === LOGIN_REQUIRED;
      if (!readOnly || refreshed || !rejected) throw error;
      current = await login(deps, origin, username, password);
      refreshed = true;
      return await postJson<T>(deps, origin, path, body, current, readOnly);
    }
  };
  return {
    ok: true,
    username,
    read: (path, body) => send(path, body, true),
    write: (path, body) => send(path, body, false),
  };
}

export async function syncOwnedSiteLogin(
  store: Pick<TaskStore, 'applyLoginCheck'>,
  account: Pick<PublishAccount, 'account_id' | 'login_identity'>,
  connection: OwnedSiteConnection,
) {
  if (!connection.ok) {
    await store.applyLoginCheck(account.account_id, {
      login_status: 'login_required',
      login_block: 'password',
      error_message: connection.message,
      account_identity: null,
    });
    return;
  }
  const bound = account.login_identity?.trim();
  await store.applyLoginCheck(account.account_id, {
    login_status: 'ready',
    login_block: null,
    error_message: null,
    account_identity: bound || connection.username,
  });
}

async function listExact(read: OwnedReader, title: string) {
  const result = await read<{ list?: WikiRow[] }>('/api/science/wiki/list', {
    keyword: title,
    limit: [0, 200],
  });
  if (!Array.isArray(result?.list))
    throw new Error('自有站文章列表返回格式无效');
  return result.list.filter((item) => item.title === title);
}

/** 自有站不走浏览器。提交上架后直接返回文章链接和审核中状态。 */
export async function publishOwnedSite(
  store: TaskStore,
  task: PublishTaskInfo,
  account: PublishAccount,
  deps: SitePublishDeps = {},
): Promise<TaskResult> {
  const failed = (error_message: string): TaskResult => ({
    status: 'failed',
    url: null,
    error_message,
    remaining_quota: null,
  });
  let writeStarted = false;
  try {
    const connection = await connectOwnedSite(store, account, deps);
    await syncOwnedSiteLogin(store, account, connection);
    if (!connection.ok) return failed(connection.message);
    const diseases = await connection.read<{
      picklist?: { disease?: Disease[] };
    }>('/api/science/disease/options', { picklist: ['disease'] });
    const library = diseases.picklist?.disease ?? [];
    const chosen = await chooseFromManuscript(task, library, deps);
    const title = chosen.title;
    const existing = await listExact(connection.read, title);
    const content =
      task.content_html.trim() || chosen.content_html || wikiContent(task);
    const diseaseIds = wikiDiseaseIds(chosen.diseases, library);
    writeStarted = true;
    await connection.write('/api/science/wiki/options', {
      add: {
        title,
        notes: '',
        channel: COLUMN,
        diseases: diseaseIds,
        author: DEFAULT_AUTHOR,
        abstract: wikiAbstract(content, task.summary),
        content,
      },
    });

    const created = (await listExact(connection.read, title)).filter(
      (item) => !existing.some((before) => before.id === item.id),
    );
    if (created.length !== 1 || !created[0].id)
      throw new Error('新增后未能按标题定位唯一文章 ID');
    const articleId = created[0].id;
    if (!task.submit) {
      return {
        status: 'success',
        url: '',
        error_message: null,
        remaining_quota: null,
      };
    }

    await connection.write('/api/science/wiki/options', {
      publish: { ids: [articleId] },
    });
    return {
      status: 'reviewing',
      url: ownedSiteLinks(articleId).join('\n'),
      error_message: null,
      remaining_quota: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : '自有站发布失败';
    return failed(
      writeStarted
        ? `${message}；提交状态不确定，需人工核对；不要重试`
        : message,
    );
  }
}

/** Read-only owned-site follow-up: resolve the exact title and real backend status. */
export async function reviewOwnedSite(
  store: TaskStore,
  task: PublishTaskInfo,
  account: PublishAccount,
  deps: SitePublishDeps = {},
): Promise<TaskResult> {
  try {
    const connection = await connectOwnedSite(store, account, deps);
    await syncOwnedSiteLogin(store, account, connection);
    if (!connection.ok) throw new Error(connection.message);
    const diseases = await connection.read<{
      picklist?: { disease?: Disease[] };
    }>('/api/science/disease/options', { picklist: ['disease'] });
    const chosen = await chooseFromManuscript(
      task,
      diseases.picklist?.disease ?? [],
      deps,
    );
    const rows = await listExact(connection.read, chosen.title);
    if (rows.length !== 1 || !rows[0]?.id) {
      return {
        status: 'reviewing',
        url: task.url ?? '',
        error_message: null,
        remaining_quota: null,
      };
    }
    const row = rows[0];
    const status = (row.status ?? '').toLowerCase();
    const isPublished = /published|online|已发布|已上架|上线/u.test(status);
    const isRejected = /rejected|failed|退回|拒绝/u.test(status);
    return {
      status: isPublished ? 'success' : isRejected ? 'failed' : 'reviewing',
      url: ownedSiteLinks(row.id).join('\n'),
      error_message: isRejected ? `后台状态：${row.status}` : null,
      remaining_quota: null,
    };
  } catch (error) {
    return {
      status: 'reviewing',
      url: task.url ?? '',
      error_message: error instanceof Error ? error.message : '复核暂不可用',
      remaining_quota: null,
    };
  }
}
