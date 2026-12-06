import { spawn } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { browsersDir } from '@/configs/dirs.js';

const PORT_START = 9300;
const PORT_END = 9399;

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
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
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
      ...roots.map((root) => join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ...fromPath,
    ];
  }

  if (platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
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
  if (!executable) throw new Error('WSL 无法启动 Windows PowerShell');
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
    if (taken.has(port)) continue;
    if (await portFree(port)) return port;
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

async function waitForEndpoint(endpoint: string) {
  const versionUrl = `${endpoint}/json/version`;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(versionUrl);
      if (response.ok) return;
    } catch {
      // 浏览器还在启动。
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('浏览器调试端口没有就绪');
}

export async function openAccountBrowser(input: {
  accountId: string;
  debugPort: number;
}) {
  const chrome = findChrome();
  if (!chrome) {
    throw new Error('未找到 Chrome 或 Chromium，请先在运行后端的系统中安装浏览器');
  }

  if (isWsl() && windowsChromeCandidates().includes(chrome)) {
    let windowsError: unknown;
    try {
      if (!/^[\da-f-]+$/iu.test(input.accountId)) {
        throw new Error('账号ID格式无效');
      }
      const script = `
$ErrorActionPreference = 'Stop'
$chrome = '${chrome.replaceAll("'", "''")}'
$account = '${input.accountId}'
$port = ${input.debugPort}
$root = Join-Path $env:LOCALAPPDATA 'CMC-Publisher\\browsers'
$profile = Join-Path $root $account
New-Item -ItemType Directory -Path $profile -Force | Out-Null
$args = @('--user-data-dir="' + $profile + '"', '--remote-debugging-port=' + $port, '--remote-debugging-address=127.0.0.1', '--remote-allow-origins=*', '--no-first-run', '--no-default-browser-check', 'about:blank') -join ' '
$process = Start-Process -FilePath $chrome -ArgumentList $args -PassThru -WindowStyle Normal
[Console]::Out.WriteLine($process.Id)
`;
      const output = runPowerShell(script);
      const windowsPid = Number(output.split(/\s+/u).at(-1));
      if (!Number.isInteger(windowsPid) || windowsPid <= 0) {
        throw new Error('Windows Chrome 没有返回有效进程号');
      }
      const endpoint = `http://127.0.0.1:${input.debugPort}`;
      try {
        await waitForEndpoint(endpoint);
        return { endpoint, pid: -windowsPid, debugPort: input.debugPort };
      } catch (error) {
        closeAccountBrowser(-windowsPid);
        throw error;
      }
    } catch (error) {
      windowsError = error;
    }

    const linuxChrome = chromeCandidates('linux', process.env).find((candidate) =>
      existsSync(candidate),
    ) ?? findPlaywrightChromium('linux', process.env);
    if (!linuxChrome) {
      throw new Error(
        `Windows Chrome 启动失败（${windowsError instanceof Error ? windowsError.message : '未知错误'}），且未找到 Linux Chromium`,
      );
    }
    return openLinuxBrowser(input, linuxChrome);
  }

  return openLinuxBrowser(input, chrome);
}

function findPlaywrightChromium(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
) {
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

async function openLinuxBrowser(
  input: { accountId: string; debugPort: number },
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
  args.push('about:blank');

  const child = spawn(chrome, args, {
    detached: true,
    stdio: 'ignore',
  });
  // spawn 的异步错误不能成为未处理事件而终止服务。
  let launchError: Error | undefined;
  child.on('error', (error) => { launchError = error; });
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
