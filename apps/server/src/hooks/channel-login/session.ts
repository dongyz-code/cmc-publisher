import { randomUUID } from 'node:crypto';
import dayjs from 'dayjs';
import { ApiError } from '@/configs/error.js';
import { recordLoginIfBrowserOpen } from '@/hooks/channel-login/check.js';
import { loginFailure } from '@/hooks/channel-login/failure.js';
import { interpretLoginHarnessResult } from '@/hooks/channel-login/flow.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';
import {
  connectOwnedSite,
  syncOwnedSiteLogin,
} from '@/hooks/customer-content/channels/site-api.js';
import {
  ensureAccountBrowser,
  findAccountBrowser,
  releaseAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import { runLoginHarness } from '@/hooks/customer-content/harness/run-task.js';
import { requiredText } from '@/hooks/customer-content/params.js';
import { isOwnedSite } from '@/store/tasks.js';

import type {
  LoginBlock,
  LoginRequiredAction,
  LoginSessionSnapshot,
  LoginStage,
  PublishAccount,
} from '@repo/types';
import type { SitePublishDeps } from '@/hooks/customer-content/channels/site-api.js';
import type {
  LoginHarnessRequest,
  LoginHarnessResponse,
} from '@/hooks/customer-content/harness/run-task.js';
import type {
  LoginCheckResult,
  LoginSessionRecord,
  LoginSessionWrite,
  TaskStore,
} from '@/store/tasks.js';

const TERMINAL = new Set(['ready', 'failed', 'cancelled', 'expired']);

function sessionExpiry() {
  return dayjs().add(30, 'minute').toDate();
}

const activeActions = new Map<string, Promise<unknown>>();
const activeLoginHarness = new Map<string, AbortController>();
const observed = new Map<string, { at: number; facts: LoginFacts }>();

type LoginFacts = LoginCheckResult & {
  qr_image: string | null;
  next_action: LoginRequiredAction;
  account_options: string[];
};

function actionFor(session: LoginSessionRecord): LoginRequiredAction {
  if (session.status !== 'active') return 'none';
  switch (session.stage) {
    case 'request_password':
      return 'provide_password';
    case 'request_phone':
      return 'provide_phone';
    case 'confirm_sms':
      return 'confirm_sms';
    case 'request_code':
      return 'provide_code';
    case 'waiting_qr_scan':
      return 'scan_qr';
    case 'waiting_phone_confirm':
      return 'confirm_on_phone';
    case 'waiting_captcha':
      return 'solve_captcha';
    case 'select_account':
      return 'select_account';
    case 'unsupported_challenge':
      return 'unsupported_challenge';
    default:
      return 'none';
  }
}

function iso(value: Date | string | null) {
  if (value == null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function nextSession(
  current: LoginSessionRecord,
  patch: Partial<
    Omit<LoginSessionWrite, 'account_id' | 'session_id' | 'version'>
  >,
): LoginSessionWrite {
  return {
    account_id: current.account_id,
    session_id: current.session_id,
    status: patch.status ?? current.status,
    stage: patch.stage ?? current.stage,
    version: current.version + 1,
    pending_request_id:
      patch.pending_request_id === undefined
        ? current.pending_request_id
        : patch.pending_request_id,
    message: patch.message ?? current.message,
    account_identity:
      patch.account_identity === undefined
        ? current.account_identity
        : patch.account_identity,
    scan_app: patch.scan_app === undefined ? current.scan_app : patch.scan_app,
    qr_version: patch.qr_version ?? current.qr_version,
    qr_created_at:
      patch.qr_created_at === undefined
        ? current.qr_created_at
        : patch.qr_created_at,
    expires_at: patch.expires_at ?? current.expires_at,
  };
}

async function save(
  store: TaskStore,
  current: LoginSessionRecord,
  patch: Partial<
    Omit<LoginSessionWrite, 'account_id' | 'session_id' | 'version'>
  >,
  closeBrowser = true,
) {
  if (TERMINAL.has(current.status)) return current;
  const updated = nextSession(current, patch);
  if (!(await store.updateLoginSession(updated, current.version))) {
    throw new ApiError('登录状态已变化，请刷新后继续');
  }
  const stored = (await store.getLoginSession(current.account_id))!;
  if (closeBrowser && TERMINAL.has(stored.status)) {
    try {
      await releaseAccountBrowser(store, stored.account_id);
    } catch (error) {
      console.error(
        'close account browser failed',
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  }
  return stored;
}

async function recover(store: TaskStore, current: LoginSessionRecord) {
  if (current.status !== 'active') return current;
  if (new Date(current.expires_at).getTime() <= Date.now()) {
    return save(store, current, {
      status: 'expired',
      stage: 'expired',
      pending_request_id: null,
      message: '登录会话已过期，请重新开始',
      scan_app: null,
    });
  }
  return current;
}

async function snapshot(
  store: TaskStore,
  session: LoginSessionRecord,
  facts?: LoginFacts | null,
): Promise<LoginSessionSnapshot> {
  const currentFacts =
    session.status !== 'active'
      ? null
      : facts === undefined
        ? observed.get(session.account_id)?.facts
        : facts;
  return {
    account_id: session.account_id,
    session_id: session.session_id,
    status: session.status,
    stage: session.stage as LoginStage,
    version: session.version,
    required_action: actionFor(session),
    pending_request_id: session.pending_request_id,
    message: session.message,
    scan_app: session.scan_app,
    qr_image: currentFacts?.qr_image ?? null,
    qr_version: session.qr_version,
    qr_created_at: iso(session.qr_created_at),
    account_identity:
      currentFacts?.account_identity ?? session.account_identity,
    account_options: currentFacts?.account_options ?? [],
    expires_at: iso(session.expires_at)!,
  };
}

async function createOrUpdate(
  store: TaskStore,
  accountId: string,
  patch: Omit<LoginSessionWrite, 'account_id' | 'version' | 'expires_at'>,
) {
  const existing = await store.getLoginSession(accountId);
  const write: LoginSessionWrite = {
    ...patch,
    account_id: accountId,
    version: (existing?.version ?? 0) + 1,
    expires_at: sessionExpiry(),
  };
  await store.saveLoginSession(write);
  return (await store.getLoginSession(accountId))!;
}

async function unsupported(
  store: TaskStore,
  session: LoginSessionRecord,
  stage: 'unsupported_challenge' | 'account_setup_required' | 'failed',
  message: string,
) {
  return save(store, session, {
    stage,
    status: 'failed',
    pending_request_id: null,
    message,
    scan_app: null,
  });
}

function safeActionError(error: unknown, secrets: (string | undefined)[] = []) {
  let message = error instanceof Error ? error.message : '浏览器操作失败';
  for (const secret of secrets) {
    if (secret) message = message.replaceAll(secret, '[已隐藏]');
  }
  return message.slice(0, 300);
}

function scanApp(channel: string) {
  if (channel === '微信公众号') return '微信';
  if (channel === '抖音') return '抖音';
  if (channel === '今日头条') return '今日头条';
  if (channel === '百家号') return '百度 App';
  return null;
}

async function transitionFromHarness(
  store: TaskStore,
  session: LoginSessionRecord,
  action: LoginHarnessRequest['action'],
  input?: string,
  loginName?: string,
  secrets: string[] = [],
): Promise<{ session: LoginSessionRecord; facts: LoginHarnessResponse }> {
  const account = await store.getAccount(session.account_id);
  const runtime = account
    ? await findAccountBrowser(session.account_id)
    : undefined;
  if (!account || !runtime) {
    const failed = await unsupported(
      store,
      session,
      'failed',
      '账号浏览器已关闭，请重新开始登录',
    );
    throw new ApiError(failed.message);
  }
  await store.markBrowserOpen(account.account_id, runtime);
  const rules = getChannelPrompt(account.channel);
  const loginUrl = account.login_url || rules.loginUrl;
  if (!loginUrl) throw new ApiError('请先配置登录地址');
  const credentials =
    action === 'start'
      ? await store.getAccountCredentials(account.account_id)
      : null;
  const controller = new AbortController();
  activeLoginHarness.set(account.account_id, controller);
  let result: LoginHarnessResponse;
  try {
    const beforeHarness = await store.getLoginSession(session.account_id);
    if (
      controller.signal.aborted ||
      !beforeHarness ||
      beforeHarness.session_id !== session.session_id ||
      beforeHarness.status !== 'active'
    )
      throw new ApiError('登录会话已结束，未启动 Harness');
    result = await runLoginHarness(
      runtime.endpoint,
      {
        action,
        account_id: account.account_id,
        account_name: account.name,
        channel: account.channel,
        login_url: loginUrl,
        auth_hosts: rules.authHosts ?? [],
        expected_identity: account.login_identity,
        login_preference: rules.loginPreference ?? 'password',
        login_steps: rules.loginSteps,
        login_check: rules.loginCheck,
        input,
        login_name: loginName,
        ...(credentials
          ? {
              saved_login_name: credentials.login_name,
              saved_password: credentials.password,
            }
          : {}),
      },
      controller.signal,
    );
  } finally {
    if (activeLoginHarness.get(account.account_id) === controller)
      activeLoginHarness.delete(account.account_id);
  }
  const current = await store.getLoginSession(session.account_id);
  if (
    !current ||
    current.session_id !== session.session_id ||
    current.status !== 'active'
  )
    throw new ApiError('登录会话已结束，已忽略过期的浏览器结果');
  observed.set(account.account_id, {
    at: Date.now(),
    facts: {
      login_status: result.login_status,
      login_block: result.login_block,
      error_message: result.error_message,
      account_identity: result.account_identity,
      qr_image: result.qr_image,
      next_action: result.next_action,
      account_options: result.account_options,
    },
  });
  const check = interpretLoginHarnessResult(result, account.login_identity);
  await store.applyLoginCheck(account.account_id, check);

  const nextAction =
    result.next_action === 'unsupported_challenge' &&
    result.login_block === 'captcha'
      ? 'solve_captcha'
      : result.next_action;

  if (
    check.login_status !== 'ready' &&
    !['observe', 'check'].includes(action) &&
    result.action_result !== 'completed' &&
    nextAction !== 'solve_captcha' &&
    !(
      action === 'start' &&
      (result.action_result === 'not_applicable' ||
        [
          'provide_password',
          'provide_phone',
          'confirm_sms',
          'scan_qr',
          'confirm_on_phone',
          'select_account',
          'unsupported_challenge',
        ].includes(result.next_action))
    ) &&
    !(
      ['start', 'respond_password', 'request_sms'].includes(action) &&
      nextAction === 'confirm_sms'
    )
  ) {
    throw new ApiError(
      result.error_message || '平台页面没有确认本次登录操作已完成',
    );
  }

  if (
    check.login_status === 'ready' &&
    account.login_identity?.trim() &&
    result.account_identity !== account.login_identity.trim()
  ) {
    const failed = await unsupported(
      store,
      session,
      'failed',
      '当前平台账号与已绑定身份不一致，请核对账号后重试',
    );
    return { session: failed, facts: result };
  }

  if (check.login_status === 'ready') {
    if (!account.login_identity?.trim() && check.account_identity) {
      await store.saveAccountIdentity(
        account.account_id,
        check.account_identity,
      );
    }
    await store.markLoginReady(account.account_id);
    const ready = await save(store, session, {
      status: 'ready',
      stage: 'ready',
      pending_request_id: null,
      message: `已核对平台账号：${check.account_identity}`,
      account_identity: check.account_identity,
      scan_app: null,
    });
    return { session: ready, facts: result };
  }

  const next: Record<
    string,
    {
      stage: LoginStage;
      block: LoginBlock | null;
      message: string;
    }
  > = {
    provide_password: {
      stage: 'request_password',
      block: 'password',
      message: '平台要求账号密码，请输入平台登录名和本次登录密码',
    },
    provide_phone: {
      stage: 'request_phone',
      block: 'sms',
      message: '平台需要手机号接收短信验证码，请输入手机号继续',
    },
    confirm_sms: {
      stage: 'confirm_sms',
      block: 'sms',
      message: '平台需要短信验证，请确认向当前账号绑定的手机号发送验证码',
    },
    provide_code: {
      stage: 'request_code',
      block: 'sms',
      message: '平台已发送短信验证码，请输入收到的验证码',
    },
    scan_qr: {
      stage: 'waiting_qr_scan',
      block: 'qr',
      message: `请使用${scanApp(account.channel) ?? '平台 App'}扫描下方登录二维码`,
    },
    confirm_on_phone: {
      stage: 'waiting_phone_confirm',
      block: 'qr',
      message: `请在${scanApp(account.channel) ?? '对应平台'} App 确认登录`,
    },
    select_account: {
      stage: 'select_account',
      block: null,
      message: '请选择本次登录要使用的平台账号',
    },
    solve_captcha: {
      stage: 'waiting_captcha',
      block: 'captcha',
      message:
        '请在当前浏览器窗口完成图片或滑动验证码，不要关闭窗口。完成后将自动核对登录状态',
    },
    unsupported_challenge: {
      stage: 'unsupported_challenge',
      block: result.login_block,
      message: result.error_message ?? '此登录验证暂不支持',
    },
    none: {
      stage: 'checking_identity',
      block: result.login_block,
      message: result.error_message ?? '正在等待平台登录状态',
    },
  };
  const target = next[nextAction];
  if (nextAction === 'unsupported_challenge') {
    const failed = await unsupported(
      store,
      session,
      'unsupported_challenge',
      target.message,
    );
    return { session: failed, facts: result };
  }
  if (action === 'observe' && session.stage === target.stage) {
    if (
      target.stage === 'waiting_captcha' &&
      dayjs(session.expires_at).isBefore(dayjs().add(10, 'minute'))
    ) {
      const extended = await save(store, session, {
        expires_at: sessionExpiry(),
      });
      return { session: extended, facts: result };
    }
    return { session, facts: result };
  }
  if (action === 'request_sms' && result.next_action === 'provide_code') {
    const updated = await save(store, session, {
      status: 'active',
      stage: 'request_code',
      pending_request_id: randomUUID(),
      message:
        result.error_message || '平台已发送短信验证码，请输入收到的验证码',
      account_identity: result.account_identity,
      scan_app: null,
    });
    return { session: updated, facts: result };
  }

  const updated = await save(store, session, {
    status: 'active',
    stage: target.stage,
    pending_request_id:
      target.stage === 'checking_identity' || target.stage === 'waiting_captcha'
        ? null
        : randomUUID(),
    ...(target.stage === 'waiting_captcha'
      ? { expires_at: sessionExpiry() }
      : {}),
    message: result.error_message || target.message,
    account_identity: result.account_identity,
    scan_app: ['waiting_qr_scan', 'waiting_phone_confirm'].includes(
      target.stage,
    )
      ? scanApp(account.channel)
      : null,
    ...(result.next_action === 'scan_qr'
      ? { qr_version: session.qr_version + 1, qr_created_at: new Date() }
      : {}),
  });
  return { session: updated, facts: result };
}

async function advance(store: TaskStore, session: LoginSessionRecord) {
  const action = session.stage === 'preparing' ? 'start' : 'observe';
  const { session: updated } = await transitionFromHarness(
    store,
    session,
    action,
  );
  return updated;
}

function loginRequestAction(stage: string): LoginHarnessRequest['action'] {
  if (stage === 'request_password') return 'respond_password';
  if (stage === 'request_phone' || stage === 'confirm_sms')
    return 'request_sms';
  if (stage === 'request_code') return 'respond_code';
  if (stage === 'select_account') return 'select_account';
  throw new ApiError('当前登录步骤不需要提交输入');
}

function shouldObserve(session: LoginSessionRecord) {
  return [
    'preparing',
    'checking_identity',
    'waiting_qr_scan',
    'waiting_phone_confirm',
    'waiting_captcha',
  ].includes(session.stage);
}

function scheduleAdvance(store: TaskStore, session: LoginSessionRecord) {
  if (!shouldObserve(session)) return;
  const recent = observed.get(session.account_id);
  if (recent && Date.now() - recent.at < 5000 && session.stage !== 'preparing')
    return;
  setTimeout(() => {
    void lockAccount(
      session.account_id,
      async () => {
        const current = await store.getLoginSession(session.account_id);
        if (
          current?.session_id === session.session_id &&
          current.status === 'active' &&
          shouldObserve(current)
        ) {
          await advance(store, current);
        }
      },
      true,
    ).catch((error) => failSessionSafely(store, session, error));
  }, 0);
}

async function stopLoginWork(accountId: string) {
  const controller = activeLoginHarness.get(accountId);
  controller?.abort();
  if (!controller) return;
  await activeActions.get(`lock:${accountId}`)?.catch(() => undefined);
}

async function lockAccount<T>(
  accountId: string,
  run: () => Promise<T>,
  waitForBusy = false,
) {
  const key = `lock:${accountId}`;
  if (waitForBusy) {
    while (activeActions.has(key)) {
      await activeActions.get(key)!.catch(() => undefined);
    }
  }
  if (activeActions.has(key)) throw new ApiError('该账号的登录操作正在处理中');
  const running = run();
  activeActions.set(key, running);
  try {
    return await running;
  } finally {
    activeActions.delete(key);
  }
}

async function finishOwnedSiteLogin(
  store: TaskStore,
  account: PublishAccount,
  deps: SitePublishDeps,
) {
  let connection;
  try {
    connection = await connectOwnedSite(store, account, deps);
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : '自有站登录失败',
    );
  }
  await syncOwnedSiteLogin(store, account, connection);
  let status: LoginSessionWrite['status'] = 'failed';
  let stage = 'failed';
  let message = '账号或密码不正确，请编辑账号凭证';
  let identity: string | null = null;
  if (connection.ok) {
    status = 'ready';
    stage = 'ready';
    identity = connection.username;
    const bound = account.login_identity?.trim();
    if (bound) identity = bound;
    message = `已用保存的密码登录：${identity}`;
  } else {
    message = connection.message;
  }
  observed.delete(account.account_id);
  const session = await createOrUpdate(store, account.account_id, {
    session_id: randomUUID(),
    status,
    stage,
    pending_request_id: null,
    message,
    account_identity: identity,
    scan_app: null,
    qr_version: 0,
    qr_created_at: null,
  });
  return snapshot(store, session);
}

export async function startLoginSession(
  store: TaskStore,
  body: { account_id?: unknown },
  deps: SitePublishDeps = {},
) {
  const accountId = requiredText(body?.account_id);
  try {
    return await lockAccount(accountId, async () => {
      const account = await store.getAccount(accountId);
      if (!account) throw new ApiError('账号不存在');
      if (await store.hasRunningTask(accountId))
        throw new ApiError('账号正在发布，请稍后登录');
      if (isOwnedSite(account.channel)) {
        return finishOwnedSiteLogin(store, account, deps);
      }
      const rules = getChannelPrompt(account.channel);
      const loginUrl = account.login_url || rules.loginUrl;
      if (!loginUrl) throw new ApiError('请先在账号设置中配置登录地址');
      let url: URL;
      try {
        url = new URL(loginUrl);
      } catch {
        throw new ApiError('登录地址必须是 HTTP(S) 地址');
      }
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new ApiError('登录地址必须是 HTTP(S) 地址');
      await store.markLoginPending(accountId);
      await ensureAccountBrowser(store, accountId, loginUrl);
      const existing = await store.getLoginSession(accountId);
      if (
        existing?.status === 'active' &&
        new Date(existing.expires_at).getTime() > Date.now()
      ) {
        scheduleAdvance(store, existing);
        return snapshot(store, existing);
      }
      observed.delete(accountId);
      const session = await createOrUpdate(store, accountId, {
        session_id: randomUUID(),
        status: 'active',
        stage: 'preparing',
        pending_request_id: null,
        message: '正在识别平台登录页面',
        account_identity: null,
        scan_app: null,
        qr_version: 0,
        qr_created_at: null,
      });
      scheduleAdvance(store, session);
      return snapshot(store, session);
    });
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.message === '该账号的登录操作正在处理中'
    ) {
      const current = await store.getLoginSession(accountId);
      if (
        current?.status === 'active' &&
        new Date(current.expires_at).getTime() > Date.now()
      ) {
        return snapshot(store, current);
      }
    }
    throw error;
  }
}

export async function getLoginSessionStatus(
  store: TaskStore,
  body: { account_id?: unknown; session_id?: unknown },
) {
  const accountId = requiredText(body?.account_id);
  const sessionId = requiredText(body?.session_id);
  let session = await store.getLoginSession(accountId);
  if (!session || session.session_id !== sessionId)
    throw new ApiError('登录会话不存在或已失效');
  session = await recover(store, session);
  scheduleAdvance(store, session);
  return snapshot(store, session, observed.get(accountId)?.facts ?? null);
}

export async function respondLoginSession(
  store: TaskStore,
  body: {
    account_id?: unknown;
    session_id?: unknown;
    pending_request_id?: unknown;
    version?: unknown;
    value?: unknown;
    login_name?: unknown;
    confirmed?: unknown;
  },
) {
  const accountId = requiredText(body?.account_id);
  const sessionId = requiredText(body?.session_id);
  const pendingId = requiredText(body?.pending_request_id);
  if (!Number.isInteger(body?.version)) throw new ApiError('参数异常');
  if (body.login_name != null && typeof body.login_name !== 'string')
    throw new ApiError('参数异常');
  return lockAccount(accountId, async () => {
    let session = await store.getLoginSession(accountId);
    if (!session || session.session_id !== sessionId)
      throw new ApiError('登录会话不存在或已失效');
    if (
      session.status !== 'active' ||
      session.pending_request_id !== pendingId ||
      session.version !== body.version
    )
      throw new ApiError('登录请求已过期，请刷新当前状态');
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      session = await recover(store, session);
      return snapshot(store, session);
    }
    if (session.stage === 'confirm_sms') {
      if (body.confirmed !== true) throw new ApiError('请先确认发送短信验证码');
    } else if (typeof body.value !== 'string' || !body.value) {
      throw new ApiError('参数异常');
    }
    const value = typeof body.value === 'string' ? body.value : '';
    const account = await store.getAccount(accountId);
    const runtime = await store.getAccountRuntime(accountId);
    if (!account || !runtime?.endpoint)
      throw new ApiError('账号浏览器已关闭，请重新开始登录');
    const action = loginRequestAction(session.stage);
    const credentials = await store.getAccountCredentials(accountId);
    if (session.stage === 'request_password') {
      const storedLoginName = credentials?.login_name;
      const loginName =
        typeof body.login_name === 'string'
          ? body.login_name.trim()
          : storedLoginName;
      if (!loginName) throw new ApiError('请输入平台登录名');
      session = await save(store, session, {
        stage: 'checking_identity',
        pending_request_id: null,
        message: '正在等待平台验证密码',
        scan_app: null,
      });
      try {
        const transition = await transitionFromHarness(
          store,
          session,
          action,
          value,
          loginName,
          [value, loginName],
        );
        return snapshot(store, transition.session, transition.facts);
      } catch (error) {
        const current = (await store.getLoginSession(accountId))!;
        session = await save(store, current, {
          stage: 'request_password',
          pending_request_id: randomUUID(),
          message: `密码提交失败：${safeActionError(error, [value, loginName])}`,
          scan_app: null,
        });
        return snapshot(store, session);
      }
    } else if (session.stage === 'request_code') {
      session = await save(store, session, {
        stage: 'checking_identity',
        pending_request_id: null,
        message: '正在等待平台验证短信验证码',
        scan_app: null,
      });
      try {
        const transition = await transitionFromHarness(
          store,
          session,
          action,
          value,
          undefined,
          [value],
        );
        return snapshot(store, transition.session, transition.facts);
      } catch (error) {
        const current = (await store.getLoginSession(accountId))!;
        session = await save(store, current, {
          stage: 'request_code',
          pending_request_id: randomUUID(),
          message: `验证码提交失败：${safeActionError(error, [value])}`,
          scan_app: null,
        });
        return snapshot(store, session);
      }
    } else if (
      session.stage === 'request_phone' ||
      session.stage === 'confirm_sms'
    ) {
      const requestStage = session.stage;
      const phone = requestStage === 'request_phone' ? value.trim() : undefined;
      if (phone !== undefined && !/^\+?[\d\s()-]{6,24}$/u.test(phone)) {
        throw new ApiError('请输入有效的手机号');
      }
      const requesting = await save(store, session, {
        stage: 'requesting_code',
        pending_request_id: null,
        message: '正在向平台请求短信验证码',
        scan_app: null,
      });
      try {
        const transition = await transitionFromHarness(
          store,
          requesting,
          action,
          undefined,
          phone,
          phone ? [phone] : [],
        );
        return snapshot(store, transition.session, transition.facts);
      } catch (error) {
        const current = (await store.getLoginSession(accountId))!;
        const retry = await save(store, current, {
          status: 'active',
          stage: requestStage,
          pending_request_id: randomUUID(),
          message: `短信请求失败：${safeActionError(error, [value])}`,
          scan_app: null,
        });
        return snapshot(store, retry);
      }
    } else if (session.stage === 'select_account') {
      session = await save(store, session, {
        stage: 'checking_identity',
        pending_request_id: null,
        message: '正在核对所选平台账号',
        scan_app: null,
      });
      try {
        const transition = await transitionFromHarness(
          store,
          session,
          action,
          value,
          undefined,
          [value],
        );
        return snapshot(store, transition.session, transition.facts);
      } catch (error) {
        const current = (await store.getLoginSession(accountId))!;
        session = await save(store, current, {
          stage: 'select_account',
          pending_request_id: randomUUID(),
          message: `平台账号选择失败：${safeActionError(error, [value])}`,
          scan_app: null,
        });
        return snapshot(store, session);
      }
    } else {
      throw new ApiError('当前登录步骤不需要提交输入');
    }
  });
}

async function finishCancelledLogin(store: TaskStore, accountId: string) {
  await stopLoginWork(accountId);
  await recordLoginIfBrowserOpen(store, accountId);
  await releaseAccountBrowser(store, accountId);
}

export async function cancelLoginSession(
  store: TaskStore,
  body: { account_id?: unknown; session_id?: unknown; version?: unknown },
) {
  const accountId = requiredText(body?.account_id);
  const sessionId = requiredText(body?.session_id);
  if (!Number.isInteger(body?.version)) throw new ApiError('参数异常');
  for (let attempt = 0; attempt < 5; attempt++) {
    const session = await store.getLoginSession(accountId);
    if (!session || session.session_id !== sessionId)
      throw new ApiError('登录会话已变化，请刷新后重试');
    if (TERMINAL.has(session.status)) {
      if (session.status === 'cancelled') {
        await finishCancelledLogin(store, accountId);
      }
      return snapshot(store, session);
    }
    try {
      const cancelled = await save(
        store,
        session,
        {
          status: 'cancelled',
          stage: 'cancelled',
          pending_request_id: null,
          message: '登录已取消',
          scan_app: null,
        },
        false,
      );
      observed.delete(accountId);
      await finishCancelledLogin(store, accountId);
      return snapshot(store, cancelled);
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        error.message !== '登录状态已变化，请刷新后继续'
      )
        throw error;
    }
  }
  throw new ApiError('登录状态持续变化，请重试取消登录');
}

export function startLoginSessionWorker(store: TaskStore) {
  let stopped = false;
  let running = false;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const sessions = await store.listActiveLoginSessions();
      for (const session of sessions) {
        if (stopped) break;
        try {
          let currentSession = session;
          await lockAccount(
            session.account_id,
            async () => {
              currentSession =
                (await store.getLoginSession(session.account_id)) ?? session;
              currentSession = await recover(store, currentSession);
              const recent = observed.get(session.account_id);
              if (
                currentSession.status === 'active' &&
                shouldObserve(currentSession) &&
                (!recent ||
                  Date.now() - recent.at >= 5000 ||
                  currentSession.stage === 'preparing')
              )
                await advance(store, currentSession);
            },
            true,
          );
        } catch (error) {
          await failSessionSafely(store, session, error);
        }
      }
    } catch (error) {
      console.error(
        'login session worker failed',
        error instanceof Error ? error.message : 'unknown error',
      );
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 2000);
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function failSessionSafely(
  store: TaskStore,
  session: LoginSessionRecord,
  error: unknown,
) {
  if (error instanceof ApiError && error.message.includes('正在处理中')) return;
  const failure = loginFailure(error);
  console.error('login session worker failed', {
    account_id: session.account_id,
    session_id: session.session_id,
    stage: session.stage,
    message: failure.message,
  });
  const current = await store.getLoginSession(session.account_id);
  if (
    !current ||
    current.session_id !== session.session_id ||
    current.status !== 'active'
  )
    return;
  observed.delete(session.account_id);
  try {
    await save(store, current, {
      status: 'failed',
      stage: 'failed',
      pending_request_id: null,
      message: failure.message,
      scan_app: null,
    });
  } catch {
    // A concurrent response already advanced this session.
  }
}
