import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { dataDir, harnessRunDir } from '@/configs/dirs.js';
import { publishOwnedSite } from './site-api.js';

import type { TestContext } from 'node:test';
import type { PublishAccount, PublishTaskInfo } from '@repo/types';
import type { TaskStore } from '@/store/tasks.js';
import type { SitePublishDeps } from './site-api.js';

function fixture(t: TestContext) {
  const task = {
    task_id: randomUUID(),
    title: '失眠的应对方法',
    brand: '',
    submit: true,
    content_html:
      '<h2 style="font-weight:700">失眠</h2><p>正文<strong>重点</strong></p>',
    content_text: '',
    file_path: null,
    summary: null,
  } as PublishTaskInfo;
  const account = { account_id: 'account-1' } as PublishAccount;
  const loginChecks: Array<{
    login_status: string;
    error_message: string | null;
  }> = [];
  const store = {
    getAccountCredentials: async () => ({
      login_url: 'https://example.test/admin/login',
      login_name: 'test',
      password: 'test',
    }),
    applyLoginCheck: async (
      _id: string,
      check: { login_status: string; error_message: string | null },
    ) => {
      loginChecks.push(check);
    },
  } as unknown as TaskStore;
  const calls: Array<{ path: string; body: any }> = [];
  let created = false;
  let harnessCalls = 0;
  const workspaces = new Set<string>();
  let preparedHtml = task.content_html;
  const deps: SitePublishDeps = {
    fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      const body = JSON.parse(String(init?.body));
      assert.ok(init?.signal, 'every request must have a deadline');
      calls.push({ path, body });
      if (path.endsWith('/auth/login'))
        return Response.json({ data: { token: 'test-token' } });
      if (path.endsWith('/wiki/list'))
        return Response.json({
          data: {
            list: created ? [{ id: 'article-1', title: body.keyword }] : [],
          },
        });
      if (path.endsWith('/disease/options'))
        return Response.json({
          data: {
            picklist: {
              disease: [
                { id: 'disease-1', name: '失眠' },
                { id: 'disease-2', name: '糖尿病' },
                { id: 'disease-3', name: '2型糖尿病' },
              ],
            },
          },
        });
      if (body.add) created = true;
      return Response.json({ data: { ok: true } });
    },
    runHarness: async (_id, endpoint, prompt, options) => {
      harnessCalls += 1;
      assert.equal(endpoint, '');
      assert.equal(options?.textOnly, true);
      assert.equal(options?.provider, undefined);
      const workspace = options!.workspace!;
      if (task.file_path) {
        assert.match(prompt, /office_render.*标题层级/);
        assert.match(prompt, /对应层级的 h1-h6/);
        assert.match(prompt, /当前工作目录的 source\.docx/);
        assert.equal(prompt.includes(task.file_path), false);
        assert.equal(existsSync(join(workspace, 'source.docx')), true);
      }
      workspaces.add(workspace);
      writeFileSync(
        join(workspace, 'choice.json'),
        JSON.stringify({
          title: task.title,
          diseases: ['失眠'],
          content_html: preparedHtml,
        }),
      );
      return { code: 0, detail: '', answer: '', workspace };
    },
  };
  t.after(() => {
    for (const workspace of workspaces) {
      rmSync(workspace, { recursive: true, force: true });
    }
    rmSync(join(dataDir, 'prepared', `wiki-${task.task_id}.json`), {
      force: true,
    });
  });
  return {
    task,
    account,
    store,
    calls,
    deps,
    setCreated: (value: boolean) => {
      created = value;
    },
    setHtml: (value: string) => {
      preparedHtml = value;
    },
    harnessCalls: () => harnessCalls,
    loginChecks,
    run: () => publishOwnedSite(store, task, account, deps),
  };
}

test('owned-site API preserves headings and formatting and returns seven links for review', async (t) => {
  const f = fixture(t);
  const result = await f.run();
  assert.equal(result.status, 'reviewing');
  assert.equal(result.url?.split('\n').length, 7);
  assert.equal(
    f.calls.find((call) => call.body.add)?.body.add.content,
    f.task.content_html,
  );
  assert.equal(f.calls.filter((call) => call.body.add).length, 1);
  assert.equal(f.calls.filter((call) => call.body.publish).length, 1);
  assert.equal(
    f.calls.find((call) => call.body.add)?.body.add.title,
    f.task.title,
  );
  assert.equal(f.harnessCalls(), 1);
  assert.equal(f.loginChecks[0]?.login_status, 'ready');
  assert.deepEqual(f.calls.find((call) => call.body.add)?.body.add.diseases, [
    'disease-1',
  ]);
});

test('HTML manuscript matches the longest disease name and asks AI only for the title', async (t) => {
  const f = fixture(t);
  f.task.content_html = '<h2>2型糖尿病</h2><p>规范治疗方式</p>';
  f.task.title = '疾病治疗';
  assert.equal((await f.run()).status, 'reviewing');
  assert.deepEqual(f.calls.find((call) => call.body.add)?.body.add.diseases, [
    'disease-3',
  ]);
  assert.equal(f.harnessCalls(), 1);
});

test('owned-site title uses the AI online title instead of the registered title', async (t) => {
  const f = fixture(t);
  f.task.title = '【图文内测】发布平台：头条 真实标题';
  f.deps.runHarness = async (_id, _endpoint, prompt, options) => {
    assert.match(prompt, /线上发文标题必须由 AI/);
    assert.match(prompt, /【】\/\[\]内部标记/);
    const workspace = options!.workspace!;
    writeFileSync(
      join(workspace, 'choice.json'),
      JSON.stringify({ title: '真实标题' }),
    );
    return { code: 0, detail: '', answer: '', workspace };
  };
  const result = await f.run();
  assert.equal(result.status, 'reviewing');
  assert.equal(
    f.calls.find((call) => call.body.add)?.body.add.title,
    '真实标题',
  );
  assert.equal(
    f.calls.find((call) => call.body.keyword)?.body.keyword,
    '真实标题',
  );
});

test('draft-only task saves through API without publishing', async (t) => {
  const f = fixture(t);
  f.task.submit = false;
  const result = await f.run();
  assert.equal(result.status, 'success');
  assert.equal(result.url, '');
  assert.equal(f.calls.filter((call) => call.body.publish).length, 0);
});

test('existing title does not stop a new publication', async (t) => {
  const f = fixture(t);
  const fetch = f.deps.fetch!;
  let listed = 0;
  f.deps.fetch = async (url, init) => {
    if (String(url).endsWith('/wiki/list')) {
      listed += 1;
      const list =
        listed === 1
          ? [{ id: 'article-old', title: f.task.title }]
          : [
              { id: 'article-old', title: f.task.title },
              { id: 'article-new', title: f.task.title },
            ];
      return Response.json({ data: { list } });
    }
    return fetch(url, init);
  };
  const result = await f.run();
  assert.equal(result.status, 'reviewing');
  assert.equal(f.calls.filter((call) => call.body.add).length, 1);
  assert.match(result.url ?? '', /article-new/u);
});

test('transient read failure retries once and then proceeds', async (t) => {
  const f = fixture(t);
  const fetch = f.deps.fetch!;
  let reads = 0;
  f.deps.fetch = async (url, init) => {
    if (String(url).endsWith('/wiki/list') && ++reads === 1)
      return new Response('', { status: 503 });
    return fetch(url, init);
  };
  assert.equal((await f.run()).status, 'reviewing');
  assert.equal(reads, 3);
});

test('HTTP authentication failure stops before AI or write operations', async (t) => {
  const f = fixture(t);
  let requests = 0;
  f.deps.fetch = async () => {
    requests += 1;
    return new Response('', { status: 401 });
  };
  assert.equal(
    (await f.run()).error_message,
    '账号或密码不正确，请编辑账号凭证',
  );
  assert.equal(f.loginChecks[0]?.login_status, 'login_required');
  assert.equal(requests, 1);
  assert.equal(f.harnessCalls(), 0);
});

test('a read that loses login signs in once more and continues', async (t) => {
  const f = fixture(t);
  const fetch = f.deps.fetch!;
  let reads = 0;
  f.deps.fetch = async (url, init) => {
    if (String(url).endsWith('/disease/options') && ++reads === 1) {
      return new Response('', { status: 401 });
    }
    return fetch(url, init);
  };
  assert.equal((await f.run()).status, 'reviewing');
  assert.equal(
    f.calls.filter((call) => String(call.path).endsWith('/auth/login')).length,
    2,
  );
});

test('missing saved password stops before calling the site', async (t) => {
  const f = fixture(t);
  f.store.getAccountCredentials = async () => ({
    login_url: 'https://example.test/admin/login',
    login_name: 'test',
    password: null,
  });
  const result = await f.run();
  assert.equal(
    result.error_message,
    '请先在账号设置中配置登录名、密码和登录地址',
  );
  assert.equal(f.calls.length, 0);
  assert.equal(f.loginChecks[0]?.login_status, 'login_required');
});

test('malformed article list stops before writing', async (t) => {
  const f = fixture(t);
  const fetch = f.deps.fetch!;
  f.deps.fetch = async (url, init) =>
    String(url).endsWith('/wiki/list')
      ? Response.json({ data: {} })
      : fetch(url, init);
  assert.match((await f.run()).error_message!, /列表返回格式无效/);
  assert.equal(f.harnessCalls(), 1);
  assert.equal(f.calls.filter((call) => call.body.add).length, 0);
});

test('uncertain save never retries the mutation or proceeds to publication', async (t) => {
  const f = fixture(t);
  const fetch = f.deps.fetch!;
  let writes = 0;
  f.deps.fetch = async (url, init) => {
    if (JSON.parse(String(init?.body)).add) {
      writes += 1;
      throw new Error('connection reset');
    }
    return fetch(url, init);
  };
  const result = await f.run();
  assert.equal(result.status, 'failed');
  assert.match(result.error_message!, /提交状态不确定.*不要重试/);
  assert.equal(writes, 1);
  assert.equal(f.calls.filter((call) => call.body.publish).length, 0);
});

test('uncertain publish request is sent only once', async (t) => {
  const f = fixture(t);
  const fetch = f.deps.fetch!;
  let writes = 0;
  f.deps.fetch = async (url, init) => {
    if (JSON.parse(String(init?.body)).publish) {
      writes += 1;
      return new Response('', { status: 502 });
    }
    return fetch(url, init);
  };
  assert.match((await f.run()).error_message!, /提交状态不确定/);
  assert.equal(writes, 1);
});

test('only choice.json in the harness workspace is read', async (t) => {
  const f = fixture(t);
  const manuscript = join(dataDir, `test-manuscript-${f.task.task_id}.docx`);
  writeFileSync(manuscript, 'source bytes');
  t.after(() => {
    rmSync(manuscript, { force: true });
    rmSync(harnessRunDir(`wiki-${f.task.task_id}`), {
      recursive: true,
      force: true,
    });
  });
  f.task.file_path = manuscript;
  f.task.content_html = '';
  f.deps.runHarness = async (_id, _endpoint, prompt, options) => {
    const workspace = options?.workspace ?? '';
    assert.match(prompt, /当前工作目录的 source\.docx/);
    assert.equal(prompt.includes(manuscript), false);
    assert.equal(existsSync(join(workspace, 'source.docx')), true);
    writeFileSync(
      join(workspace, `wiki-${f.task.task_id}.json`),
      JSON.stringify({
        diseases: ['失眠'],
        content_html: '<p>正文</p>',
      }),
    );
    return { code: 0, detail: '', answer: '', workspace };
  };
  assert.match((await f.run()).error_message!, /未能从稿件确定关联疾病/);
});

test('same-task retry reuses prepared upload and a changed upload invalidates it', async (t) => {
  const f = fixture(t);
  const manuscript = join(dataDir, `test-manuscript-${f.task.task_id}.docx`);
  writeFileSync(manuscript, 'source bytes');
  t.after(() => rmSync(manuscript, { force: true }));
  f.task.file_path = manuscript;
  f.task.content_html = '';
  f.setHtml('<h2>失眠的应对方法</h2><p>正文</p>');
  assert.equal((await f.run()).status, 'reviewing');
  f.setCreated(false);
  assert.equal((await f.run()).status, 'reviewing');
  assert.equal(f.harnessCalls(), 1);
  writeFileSync(manuscript, 'changed source bytes');
  f.setHtml('<h2>失眠的应对方法</h2><h3>新增小标题</h3><p>正文</p>');
  f.setCreated(false);
  assert.equal((await f.run()).status, 'reviewing');
  assert.equal(f.harnessCalls(), 2);
});

test('uploaded manuscript uses rendered heading structure without a browser', async (t) => {
  const f = fixture(t);
  const manuscript = join(dataDir, `test-manuscript-${f.task.task_id}.docx`);
  writeFileSync(manuscript, 'test source bytes');
  t.after(() => rmSync(manuscript, { force: true }));
  f.task.file_path = manuscript;
  f.task.content_html = '';
  const html =
    '<h2>失眠的表现</h2><p>正文</p><h3>应对方法</h3><ul><li>重点</li></ul>';
  f.setHtml(html);
  assert.equal((await f.run()).status, 'reviewing');
  assert.equal(f.calls.find((call) => call.body.add)?.body.add.content, html);
});
