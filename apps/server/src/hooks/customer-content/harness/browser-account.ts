import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { browsersDir } from '@/configs/dirs.js';

import type { TaskStore } from '@/store/tasks.js';

const PORT_START = 9300;
const PORT_END = 9399;
const pendingPorts = new Set<number>();
type AccountBrowser = { endpoint: string; pid: number; debugPort: number };
const opening = new Map<string, Promise<AccountBrowser>>();

export function accountBrowserDir(accountId: string) {
  return join(browsersDir, accountId);
}

function playwrightCache(platform: NodeJS.Platform, env: NodeJS.ProcessEnv) {
  if (env.PLAYWRIGHT_BROWSERS_PATH) return env.PLAYWRIGHT_BROWSERS_PATH;
  if (platform === 'win32') {
    return join(
      env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
      'ms-playwright',
    );
  }
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'ms-playwright');
}

function chromeCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv) {
  const names =
    platform === 'win32'
      ? ['chrome.exe']
      : [
          'google-chrome',
          'google-chrome-stable',
          'chromium',
          'chromium-browser',
        ];
  const fromPath = (env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .flatMap((dir) => names.map((name) => join(dir, name)));

  if (platform === 'win32') {
    const roots = [
      env.LOCALAPPDATA,
      env.PROGRAMFILES,
      env['PROGRAMFILES(X86)'],
      env.PROGRAMW6432,
    ].filter((root): root is string => Boolean(root));
    return [
      ...roots.map((root) =>
        join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ),
      ...fromPath,
    ];
  }

  if (platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      join(
        homedir(),
        'Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      ),
      ...fromPath,
    ];
  }

  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    ...fromPath,
  ];
}

function isWsl(platform = process.platform) {
  if (platform !== 'linux') return false;
  try {
    return /microsoft|wsl/iu.test(readFileSync('/proc/version', 'utf8'));
  } catch {
    return false;
  }
}

function windowsChromeCandidates() {
  return [
    '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe',
    '/mnt/c/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ];
}

function windowsPowerShell() {
  const candidates = [
    '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
    'powershell.exe',
  ];
  return candidates.find((candidate) =>
    candidate.includes('/') ? existsSync(candidate) : true,
  );
}

function runPowerShell(script: string, timeout = 5000) {
  const executable = windowsPowerShell();
  if (!executable) throw new Error('无法启动 Windows PowerShell');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = spawnSync(
    executable,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { encoding: 'utf8', timeout, windowsHide: true },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || 'Windows Chrome 启动失败');
  }
  return result.stdout.trim();
}

function findWindowsChrome() {
  if (!isWsl()) return undefined;
  return windowsChromeCandidates().find((candidate) => existsSync(candidate));
}

/** 正在运行的窗口优先。WSL 和原生 Windows 都问本机 PowerShell，不依赖写死的安装路径。 */
function discoverWindowsChrome(): string | undefined {
  if (!isWsl() && process.platform !== 'win32') return undefined;
  try {
    const output = runPowerShell(
      `
$ErrorActionPreference = 'Stop'
$running = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'msedge.exe'" | Where-Object {
  $_.ExecutablePath -and ($_.CommandLine -notmatch '--type=')
} | Select-Object -ExpandProperty ExecutablePath -Unique)
$chrome = @($running | Where-Object { $_ -match '\\\\chrome\\.exe$' } | Select-Object -First 1)
if ($chrome.Count -ge 1) { [Console]::Out.WriteLine($chrome[0]); exit 0 }
if ($running.Count -ge 1) { [Console]::Out.WriteLine($running[0]); exit 0 }
$candidates = @(
  (Join-Path $env:ProgramFiles 'Google\\Chrome\\Application\\chrome.exe'),
  (Join-Path \${env:ProgramFiles(x86)} 'Google\\Chrome\\Application\\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\\Chrome\\Application\\chrome.exe'),
  (Join-Path \${env:ProgramFiles(x86)} 'Microsoft\\Edge\\Application\\msedge.exe')
)
foreach ($path in $candidates) {
  if ($path -and (Test-Path -LiteralPath $path)) { [Console]::Out.WriteLine($path); exit 0 }
}
`,
      10_000,
    );
    const path = output
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => /^[a-z]:\\/iu.test(line));
    return path;
  } catch {
    return undefined;
  }
}

function playwrightChromePattern(platform: NodeJS.Platform) {
  if (platform === 'win32') {
    return [
      'chromium-*/chrome-win/chrome.exe',
      'chromium-*/chrome-win64/chrome.exe',
    ];
  }
  if (platform === 'darwin') {
    return [
      'chromium-*/chrome-mac/Chromium.app/Contents/MacOS/Chromium',
      'chromium-*/chrome-mac-*/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  return ['chromium-*/chrome-linux*/chrome'];
}

export function findChrome(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
) {
  if (isWsl(platform)) {
    const windowsChrome = findWindowsChrome();
    if (windowsChrome) return windowsChrome;
  }
  const installed = chromeCandidates(platform, env).find((candidate) =>
    existsSync(candidate),
  );
  if (installed) return installed;

  const cache = playwrightCache(platform, env);
  if (cache === '0') return undefined;
  for (const pattern of playwrightChromePattern(platform)) {
    const browser = globSync(pattern, { cwd: cache })
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((candidate) => join(cache, candidate))
      .find((candidate) => existsSync(candidate));
    if (browser) return browser;
  }
  return undefined;
}

function portFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve(true));
    });
  });
}

export async function allocateDebugPort(used: number[]) {
  const taken = new Set(used);
  for (let port = PORT_START; port <= PORT_END; port += 1) {
    if (taken.has(port) || pendingPorts.has(port)) continue;
    pendingPorts.add(port);
    if (await portFree(port)) return port;
    pendingPorts.delete(port);
  }
  throw new Error('没有可用的浏览器调试端口');
}

export function browserAlive(pid: number | null) {
  if (!pid) return false;
  if (pid < 0) {
    try {
      runPowerShell(
        `if (Get-Process -Id ${Math.abs(pid)} -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }`,
        1500,
      );
      return true;
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForEndpoint(endpoint: string, timeoutMs = 10_000) {
  const versionUrl = `${endpoint}/json/version`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(versionUrl, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        const version = (await response.json()) as { Browser?: string };
        if (/chrome|chromium|edg/iu.test(version.Browser ?? '')) return;
      }
    } catch {
      // 浏览器还在启动。
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('浏览器调试端口没有就绪');
}

const ACCOUNT_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu;

/** PowerShell ConvertTo-Json 在只有一个元素时会脱掉数组。 */
function jsonList<T>(raw: string): T[] {
  const text = raw.trim();
  if (!text) return [];
  const parsed = JSON.parse(text) as T | T[] | null;
  if (parsed == null || parsed === '') return [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** WSL 里 Windows 进程号记成负数，避免和 Linux 进程号混在一起。原生 Windows 的进程号就是正数。 */
function isWindowsBrowser(pid: number) {
  if (isWsl()) return pid < 0;
  return process.platform === 'win32' && pid > 0;
}

function usesProfile(command: string, profile: string) {
  return (
    command.includes(`--user-data-dir=${profile} `) ||
    command.includes(`--user-data-dir="${profile}" `)
  );
}

/** Read process metadata only; all platform pages remain under Harness control. */
function accountProcesses(
  accountId: string,
  options: { allowMissingPort?: boolean } = {},
): AccountBrowser[] {
  if (!/^[\da-f-]+$/iu.test(accountId)) throw new Error('账号ID格式无效');
  const found: AccountBrowser[] = [];
  if (process.platform === 'linux') {
    const profile = accountBrowserDir(accountId);
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/u.test(entry)) continue;
      try {
        const executable = readlinkSync(`/proc/${entry}/exe`);
        if (
          !/\/(?:chrome|chromium|chromium-browser|google-chrome(?:-stable)?)$/u.test(
            executable,
          )
        )
          continue;
        // Chromium can rewrite argv into a single space-separated process title.
        const command = readFileSync(
          `/proc/${entry}/cmdline`,
          'utf8',
        ).replaceAll('\0', ' ');
        if (/(?:^|\s)--type=/u.test(command)) continue;
        if (!usesProfile(command, profile)) continue;
        const port = Number(
          command.match(/(?:^|\s)--remote-debugging-port=(\d+)(?:\s|$)/u)?.[1],
        );
        if (!Number.isInteger(port) || port <= 0 || port > 65535) {
          if (!options.allowMissingPort)
            throw new Error('账号浏览器未启用有效调试端口');
          found.push({ pid: Number(entry), debugPort: 0, endpoint: '' });
          continue;
        }
        found.push({
          pid: Number(entry),
          debugPort: port,
          endpoint: `http://127.0.0.1:${port}`,
        });
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code === 'ENOENT' ||
          (error as NodeJS.ErrnoException).code === 'EACCES'
        )
          continue;
        throw error;
      }
    }
  }
  if (isWsl() || process.platform === 'win32') {
    const profileScript = `Join-Path (Join-Path $env:LOCALAPPDATA 'CMC-Publisher\\browsers') '${accountId}'`;
    const output = runPowerShell(
      `
$ErrorActionPreference = 'Stop'
$profile = ${profileScript}
$found = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'msedge.exe' OR Name = 'chromium.exe'" | Where-Object {
  $line = $_.CommandLine
  if (!$line -or $line -match '--type=') { return $false }
  $match = [regex]::Match($line, '--user-data-dir=(?:"([^\"]+)"|(\\S+))')
  $dir = ($match.Groups[1].Value + $match.Groups[2].Value).TrimEnd('\\','/')
  $want = $profile.TrimEnd('\\','/')
  $match.Success -and ($dir -ieq $want -or $dir.EndsWith('${accountId}'))
} | ForEach-Object {
  $match = [regex]::Match($_.CommandLine, '--remote-debugging-port=(\\d+)')
  if ($match.Success) {
    @{ pid = $_.ProcessId; port = [int]$match.Groups[1].Value }
  } else {
    @{ pid = $_.ProcessId; port = 0 }
  }
})
ConvertTo-Json -InputObject $found -Compress
`,
      10_000,
    );
    for (const item of jsonList<{ pid: number; port: number }>(output)) {
      if (!Number.isInteger(item.port) || item.port <= 0 || item.port > 65535) {
        if (!options.allowMissingPort)
          throw new Error('账号浏览器调试端口无效');
        found.push({
          pid: isWsl() ? -item.pid : item.pid,
          debugPort: 0,
          endpoint: '',
        });
        continue;
      }
      found.push({
        pid: isWsl() ? -item.pid : item.pid,
        debugPort: item.port,
        endpoint: `http://127.0.0.1:${item.port}`,
      });
    }
  }
  return found;
}

function runningLinuxAccountIds() {
  if (process.platform !== 'linux') return [];
  const root = browsersDir.endsWith('/') ? browsersDir : `${browsersDir}/`;
  const ids = new Set<string>();
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/u.test(entry)) continue;
    try {
      const executable = readlinkSync(`/proc/${entry}/exe`);
      if (
        !/\/(?:chrome|chromium|chromium-browser|google-chrome(?:-stable)?)$/u.test(
          executable,
        )
      )
        continue;
      const command = readFileSync(`/proc/${entry}/cmdline`, 'utf8').replaceAll(
        '\0',
        ' ',
      );
      if (/(?:^|\s)--type=/u.test(command)) continue;
      const profile = command.match(/--user-data-dir=(?:"([^"]+)"|(\S+))/u);
      const dir = profile?.[1] || profile?.[2] || '';
      if (!dir.startsWith(root)) continue;
      const accountId = dir.slice(root.length).split(/[\\/]/u)[0] ?? '';
      if (ACCOUNT_ID.test(accountId)) ids.add(accountId.toLowerCase());
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === 'ENOENT' ||
        (error as NodeJS.ErrnoException).code === 'EACCES'
      )
        continue;
      throw error;
    }
  }
  return [...ids];
}

function runningWindowsAccountIds() {
  if (!isWsl() && process.platform !== 'win32') return [];
  const output = runPowerShell(
    `
$ErrorActionPreference = 'Stop'
$ids = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'msedge.exe' OR Name = 'chromium.exe'" | ForEach-Object {
  $line = $_.CommandLine
  if (-not $line -or $line -match '--type=') { return }
  $match = [regex]::Match($line, 'CMC-Publisher\\\\browsers\\\\([0-9a-fA-F-]{36})')
  if ($match.Success) { $match.Groups[1].Value.ToLower() }
})
ConvertTo-Json -InputObject @($ids) -Compress
`,
    10_000,
  );
  return jsonList<string>(output).filter((id) => ACCOUNT_ID.test(id));
}

function runningAccountBrowserIds() {
  const ids = new Set(runningLinuxAccountIds());
  try {
    for (const id of runningWindowsAccountIds()) ids.add(id.toLowerCase());
  } catch (error) {
    console.error(
      'list windows account browsers failed',
      error instanceof Error ? error.message : 'unknown error',
    );
  }
  return [...ids];
}

function selectAccountBrowser(instances: AccountBrowser[]) {
  const windows = instances.filter((item) => isWindowsBrowser(item.pid));
  const linux = instances.filter(
    (item) => item.pid > 0 && !isWindowsBrowser(item.pid),
  );
  if (windows.length > 1) {
    throw new Error(
      '同一账号存在多个浏览器实例，请先关闭重复实例；未自动选择或切换',
    );
  }
  if (windows.length === 1) {
    for (const extra of linux) {
      try {
        closeAccountBrowser(extra.pid);
      } catch {
        // 真实浏览器已在，重复的 Linux 窗口关掉即可。
      }
    }
    return windows[0];
  }
  if (linux.length > 1) {
    throw new Error(
      '同一账号存在多个浏览器实例，请先关闭重复实例；未自动选择或切换',
    );
  }
  return linux[0];
}

export async function findAccountBrowser(accountId: string) {
  const instance = selectAccountBrowser(accountProcesses(accountId));
  if (instance) {
    try {
      await waitForEndpoint(instance.endpoint);
    } catch {
      throw new Error(
        '已找到该账号浏览器，但调试端口无法连接；保留原实例，未另开浏览器',
      );
    }
  }
  return instance;
}

function windowsAccountBrowsers(accountId: string) {
  return accountProcesses(accountId, { allowMissingPort: true }).filter(
    (item) => isWindowsBrowser(item.pid) && item.debugPort > 0,
  );
}

/** 调试端口能打开就说明窗口已经起来。进程命令行可能晚一拍，不能拿它否决已经连通的端口。 */
async function waitForLaunchedWindowsBrowser(
  accountId: string,
  debugPort: number,
  pid: number,
) {
  const requested = `http://127.0.0.1:${debugPort}`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      await waitForEndpoint(requested, 800);
      const matched = windowsAccountBrowsers(accountId).find(
        (item) => item.debugPort === debugPort,
      );
      return (
        matched ?? {
          endpoint: requested,
          pid: isWsl() ? -Math.abs(pid) : pid,
          debugPort,
        }
      );
    } catch {
      // 申请的端口还没开始监听。
    }
    try {
      const windows = windowsAccountBrowsers(accountId);
      if (windows.length > 1) {
        throw new Error(
          '同一账号存在多个浏览器实例，请先关闭重复实例；未自动选择或切换',
        );
      }
      if (windows[0]) {
        await waitForEndpoint(windows[0].endpoint, 800);
        return windows[0];
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('多个浏览器'))
        throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error('Windows Chrome 已启动，但调试端口没有就绪');
}

/** 关掉这个账号的浏览器进程。登录 cookie 留在该账号的配置目录里。 */
export async function releaseAccountBrowser(
  store: TaskStore,
  accountId: string,
) {
  try {
    for (const instance of accountProcesses(accountId, {
      allowMissingPort: true,
    })) {
      try {
        closeAccountBrowser(instance.pid);
      } catch {
        // 进程已经退出。
      }
    }
  } catch (error) {
    console.error(
      'close account browser failed',
      accountId,
      error instanceof Error ? error.message : 'unknown error',
    );
  }
  await store.markBrowserClosed(accountId);
}

/** 服务启动时保留发布现场和进行中登录会话，其余空闲浏览器关闭。 */
export async function closeIdleAccountBrowsers(store: TaskStore) {
  for (const accountId of runningAccountBrowserIds()) {
    try {
      if (await store.hasActiveLoginSession(accountId)) continue;
      if ((await store.getAccountRuntime(accountId))?.browser_hold) continue;
      await releaseAccountBrowser(store, accountId);
    } catch (error) {
      console.error(
        'close account browser failed',
        accountId,
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  }
}

/** All entry points recover the browser by its account profile, not a stale PID. */
export async function ensureAccountBrowser(
  store: TaskStore,
  accountId: string,
  loginUrl: string,
) {
  const active = opening.get(accountId);
  if (active) return active;
  const pending = (async () => {
    const existing = await findAccountBrowser(accountId);
    if (existing) {
      await store.markBrowserOpen(accountId, existing);
      return existing;
    }
    const runtime = await store.getAccountRuntime(accountId);
    const debugPort =
      runtime?.debug_port &&
      !pendingPorts.has(runtime.debug_port) &&
      (await portFree(runtime.debug_port))
        ? runtime.debug_port
        : await allocateDebugPort(await store.usedDebugPorts());
    pendingPorts.add(debugPort);
    const opened = await openAccountBrowser({ accountId, debugPort, loginUrl });
    const confirmed = await findAccountBrowser(accountId);
    if (!confirmed || confirmed.debugPort !== opened.debugPort) {
      throw new Error('账号浏览器实例与启动记录不一致，未连接其他实例');
    }
    await store.markBrowserOpen(accountId, confirmed);
    return confirmed;
  })();
  opening.set(accountId, pending);
  try {
    return await pending;
  } finally {
    opening.delete(accountId);
  }
}

export async function openAccountBrowser(input: {
  accountId: string;
  debugPort: number;
  loginUrl: string;
}) {
  try {
    return await launchAccountBrowser(input);
  } finally {
    pendingPorts.delete(input.debugPort);
  }
}

async function launchAccountBrowser(input: {
  accountId: string;
  debugPort: number;
  loginUrl: string;
}) {
  const loginUrl = new URL(input.loginUrl);
  if (
    !['http:', 'https:'].includes(loginUrl.protocol) ||
    loginUrl.username ||
    loginUrl.password
  ) {
    throw new Error('登录地址必须是 HTTP(S) 地址');
  }
  const windowsChrome = discoverWindowsChrome();
  if (windowsChrome) {
    if (!/^[\da-f-]+$/iu.test(input.accountId)) {
      throw new Error('账号ID格式无效');
    }
    const script = `
$ErrorActionPreference = 'Stop'
$chrome = '${windowsChrome.replaceAll("'", "''")}'
$account = '${input.accountId}'
$port = ${input.debugPort}
$url = '${loginUrl.href.replaceAll("'", "''")}'
$root = Join-Path $env:LOCALAPPDATA 'CMC-Publisher\\browsers'
$profile = Join-Path $root $account
New-Item -ItemType Directory -Path $profile -Force | Out-Null
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $chrome
$psi.UseShellExecute = $true
$psi.Arguments = @(
  ('--user-data-dir="' + $profile + '"'),
  ('--remote-debugging-port=' + $port),
  '--remote-debugging-address=127.0.0.1',
  '--remote-allow-origins=*',
  '--no-first-run',
  '--no-default-browser-check',
  $url
) -join ' '
$process = [System.Diagnostics.Process]::Start($psi)
if (-not $process) { throw 'Windows Chrome 没有启动' }
[Console]::Out.WriteLine($process.Id)
`;
    const output = runPowerShell(script);
    const windowsPid = Number(output.split(/\s+/u).at(-1));
    if (!Number.isInteger(windowsPid) || windowsPid <= 0) {
      throw new Error('Windows Chrome 没有返回有效进程号');
    }
    return waitForLaunchedWindowsBrowser(
      input.accountId,
      input.debugPort,
      windowsPid,
    );
  }

  const chrome = findChrome();
  if (!chrome)
    throw new Error('当前没有正在运行的浏览器，也没有可启动的 Chrome');
  return openLinuxBrowser(input, chrome);
}

async function openLinuxBrowser(
  input: { accountId: string; debugPort: number; loginUrl: string },
  chrome: string,
) {
  const userDataDir = accountBrowserDir(input.accountId);
  mkdirSync(userDataDir, { recursive: true });
  const args = [
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${input.debugPort}`,
    '--remote-debugging-address=127.0.0.1',
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
  ];
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  args.push(new URL(input.loginUrl).href);

  const child = spawn(chrome, args, {
    detached: true,
    stdio: 'ignore',
  });
  // spawn 的异步错误不能成为未处理事件而终止服务。
  let launchError: Error | undefined;
  child.on('error', (error) => {
    launchError = error;
  });
  child.unref();
  if (!child.pid) throw new Error('浏览器没有启动');
  const endpoint = `http://127.0.0.1:${input.debugPort}`;
  try {
    await waitForEndpoint(endpoint);
  } catch (error) {
    closeAccountBrowser(child.pid);
    throw launchError ?? error;
  }
  return { endpoint, pid: child.pid, debugPort: input.debugPort };
}

export function closeAccountBrowser(pid: number | null) {
  if (!browserAlive(pid) || !pid) return;
  if (pid < 0) {
    try {
      runPowerShell(
        `Stop-Process -Id ${Math.abs(pid)} -Force -ErrorAction SilentlyContinue`,
      );
    } catch {
      // The account may already have closed its Windows browser.
    }
    return;
  }
  process.kill(pid, 'SIGTERM');
}
