import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { browsersDir } from '@/configs/dirs.js';

const PORT_START = 9300;
const PORT_END = 9399;

export function accountBrowserDir(accountId: string) {
  return join(browsersDir, accountId);
}

export function findChrome() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find((candidate) => existsSync(candidate));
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
  headless: boolean;
  debugPort: number;
}) {
  const chrome = findChrome();
  if (!chrome) throw new Error('未找到 Chrome，请设置 CHROME_PATH');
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
  if (input.headless) args.push('--headless=new');
  args.push('about:blank');

  const child = spawn(chrome, args, {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  if (!child.pid) throw new Error('浏览器没有启动');
  const endpoint = `http://127.0.0.1:${input.debugPort}`;
  try {
    await waitForEndpoint(endpoint);
  } catch (error) {
    process.kill(child.pid, 'SIGTERM');
    throw error;
  }
  return { endpoint, pid: child.pid, debugPort: input.debugPort };
}

export function closeAccountBrowser(pid: number | null) {
  if (!browserAlive(pid) || !pid) return;
  process.kill(pid, 'SIGTERM');
}
