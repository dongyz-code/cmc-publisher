import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIRS } from '@/configs/dirs.js';
import { ApiError } from '@/configs/error.js';
import { withLoginLock } from '@/hooks/channel-login/activity.js';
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

import type { PublishAccount } from '@repo/types';
import type { SitePublishDeps } from '@/hooks/customer-content/channels/site-api.js';
import type { LoginHarnessRequest } from '@/hooks/customer-content/harness/run-task.js';
import type { LoginCheckResult, TaskStore } from '@/store/tasks.js';

function qrImagePath(accountId: string) {
  return join(DIRS.TEMP, `qr-${accountId}.png`);
}

export function qrImageBase64(accountId: string): string | null {
  try {
    return readFileSync(qrImagePath(accountId)).toString('base64');
  } catch {
    return null;
  }
}

function validLoginUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApiError('登录地址必须是 HTTP(S) 地址');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new ApiError('登录地址必须是 HTTP(S) 地址');
  }
  return url;
}

export function checkLoginRequest(
  account: PublishAccount,
): LoginHarnessRequest {
  const channel = getChannelPrompt(account.channel);
  const loginUrl = account.login_url || channel.loginUrl;
  if (!loginUrl) throw new ApiError('请先在账号设置中配置登录地址');
  validLoginUrl(loginUrl);
  return {
    action: 'check',
    account_id: account.account_id,
    account_name: account.name,
    channel: account.channel,
    login_url: loginUrl,
    auth_hosts: channel.authHosts ?? [],
    expected_identity: account.login_identity,
    login_preference: channel.loginPreference ?? 'password',
    login_steps: channel.loginSteps,
    login_check: channel.loginCheck,
  };
}

/** Login state is determined by Harness AI from the attached account tab. */
export async function runLoginCheck(
  account: PublishAccount,
  endpoint: string,
): Promise<LoginCheckResult> {
  const response = await runLoginHarness(endpoint, checkLoginRequest(account));
  return interpretLoginHarnessResult(response, account.login_identity);
}

export type CloseLoginDeps = {
  findBrowser?: (
    accountId: string,
  ) => Promise<{ endpoint: string } | undefined>;
  runCheck?: typeof runLoginCheck;
};

/** 关闭前读取已经打开的页面。人手动扫码后，这里把登录结果写入账号。读不到则保持原状态。 */
export async function recordLoginIfBrowserOpen(
  store: TaskStore,
  accountId: string,
  deps: CloseLoginDeps = {},
) {
  const findBrowser = deps.findBrowser ?? findAccountBrowser;
  const runCheck = deps.runCheck ?? runLoginCheck;
  let endpoint = '';
  try {
    const browser = await findBrowser(accountId);
    endpoint = browser?.endpoint ?? '';
  } catch (error) {
    console.error(
      'read login before close failed',
      accountId,
      error instanceof Error ? error.message : 'unknown error',
    );
    return;
  }
  if (!endpoint) return;
  const account = await store.getAccount(accountId);
  if (!account) return;
  try {
    await withLoginLock(accountId, async () => {
      if (await store.hasRunningTask(accountId)) return;
      const check = await runCheck(account, endpoint);
      await store.applyLoginCheck(accountId, check);
    });
  } catch (error) {
    console.error(
      'read login before close failed',
      accountId,
      error instanceof Error ? error.message : 'unknown error',
    );
  }
}

async function checkOwnedSite(
  store: TaskStore,
  account: PublishAccount,
  deps: SitePublishDeps,
) {
  const rules = getChannelPrompt(account.channel);
  let connection;
  try {
    connection = await connectOwnedSite(store, account, deps);
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : '自有站登录失败',
    );
  }
  await syncOwnedSiteLogin(store, account, connection);
  let check: LoginCheckResult;
  if (!connection.ok) {
    check = {
      login_status: 'login_required',
      login_block: 'password',
      error_message: connection.message,
      account_identity: null,
    };
  } else {
    const bound = account.login_identity?.trim();
    let accountIdentity = connection.username;
    if (bound) accountIdentity = bound;
    check = {
      login_status: 'ready',
      login_block: null,
      error_message: null,
      account_identity: accountIdentity,
    };
  }
  return {
    ...check,
    qr_image: null,
    login_instructions: rules.loginSteps,
  };
}

export async function checkAccount(
  store: TaskStore,
  body: { account_id?: string } | undefined,
  deps: SitePublishDeps = {},
) {
  const accountId = requiredText(body?.account_id);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  if (isOwnedSite(account.channel)) {
    return withLoginLock(accountId, async () => {
      if (await store.hasRunningTask(accountId))
        throw new ApiError('账号正在发布，请稍后检查');
      if (await store.hasActiveLoginSession(accountId))
        throw new ApiError('账号正在登录会话中，请先完成或取消登录');
      return checkOwnedSite(store, account, deps);
    });
  }
  return withLoginLock(accountId, async () => {
    if (await store.hasRunningTask(accountId))
      throw new ApiError('账号正在发布，请稍后检查');
    if (await store.hasActiveLoginSession(accountId))
      throw new ApiError('账号正在登录会话中，请先完成或取消登录');
    const request = checkLoginRequest(account);
    try {
      const { endpoint } = await ensureAccountBrowser(
        store,
        accountId,
        request.login_url,
      );
      const result = await runLoginHarness(endpoint, request);
      const check = interpretLoginHarnessResult(
        result,
        account.login_identity,
      ) satisfies LoginCheckResult;
      await store.applyLoginCheck(accountId, check);
      mkdirSync(DIRS.TEMP, { recursive: true });
      if (result.qr_image) {
        writeFileSync(
          qrImagePath(accountId),
          Buffer.from(result.qr_image, 'base64'),
        );
      } else {
        rmSync(qrImagePath(accountId), { force: true });
      }
      return {
        ...check,
        qr_image: result.qr_image,
        login_instructions: request.login_steps,
      };
    } finally {
      try {
        await releaseAccountBrowser(store, accountId);
      } catch (error) {
        console.error(
          'close account browser failed',
          error instanceof Error ? error.message : 'unknown error',
        );
      }
    }
  });
}
