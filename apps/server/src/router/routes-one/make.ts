import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readdir, writeFile } from 'node:fs/promises';
import { join, parse, relative } from 'node:path';
import { fse, run } from '@m170/utils/node';

const require = createRequire(import.meta.url);

/** 格式化文件。直接用当前 node 启动 prettier，避免 Windows 上 spawn pnpm 找不到 pnpm.cmd。 */
async function formatFile(file: string) {
  const prettierBin = require.resolve('prettier/bin/prettier.cjs');
  const child = spawn(
    process.execPath,
    [prettierBin, '--write', '--log-level', 'silent', file],
    {
      stdio: ['inherit', 'inherit', 'inherit'],
    },
  );
  await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(code);
      } else {
        reject(new Error(`prettier failed with code ${code}`));
      }
    });
  });
}

/**
 * 1. routes 下按文件夹拆分，每个文件夹是一组路由, 文件夹分组 按 . 区分
 * 2. 每个文件默认导出的是一个 RouteOptions 对象
 * 3. 都导入到单文件吧，然后通过 URL 快速查找即可（注册是一次性的）
 * 4. src/router/routes-one/index.ts 为自动生成文件，请勿手改，使用 pnpm route:make 生成
 */
async function mergeAPIByDir({ dir, target }: { dir: string; target: string }) {
  const routesMap: Record<string, string[]> = {};

  const imports: { name: string; text: string }[] = [];

  const { dir: targetDir } = parse(target);

  const min = async (group: string) => {
    const groupDir = join(dir, group);
    const items = await readdir(groupDir);

    const groupArr = group.split('.');

    items.forEach((item) => {
      if (item.startsWith('_')) {
        return;
      }
      const name = [group, item].map((x) => x.replace(/-|\./g, '_')).join('_');
      let file = relative(targetDir, join(groupDir, item)).replace(/\\/g, '/');
      if (!file.startsWith('.')) {
        file = `./${file}`;
      }
      if (file.endsWith('.ts')) {
        file = file.slice(0, -3) + '.js';
      }
      imports.push({ name, text: `import ${name} from "${file}";` });

      let fullKey = '';
      for (let i = 0; i < groupArr.length; i++) {
        const key = groupArr[i];
        fullKey = fullKey ? `${fullKey}.${key}` : key;
        if (!routesMap[fullKey]) {
          routesMap[fullKey] = [];
        }
        routesMap[fullKey].push(name);
      }
    });
  };
  const dirs = await readdir(dir);
  await Promise.all(dirs.map(min));

  Object.values(routesMap).forEach((value) => {
    value.sort((a, b) => a.localeCompare(b));
  });

  imports.sort((a, b) => a.name.localeCompare(b.name));
  const strs: string[] = [
    `/** ======= 此文件自动生成，请勿修改 ======= */`,
    `import type { RouteOptions } from 'fastify';`,
    ...imports.map((x) => x.text),
    ``,
    `export const routesMap = { 
    ${Object.keys(routesMap)
      .sort()
      .map(
        (key) => `'${key}': [${routesMap[key].join(',')}] as RouteOptions[],`,
      )
      .join('\n')}
    }`,
  ];
  await writeFile(target, strs.join('\n'), 'utf8');
  imports.length = 0;
}

run(async () => {
  const routerDir = join(import.meta.dirname, '..');
  const dir = join(routerDir, 'routes');

  if (!(await fse.pathExists(dir))) {
    return;
  }
  const target = join(routerDir, 'routes-one/index.ts');
  await mergeAPIByDir({ dir, target });
  await formatFile(target);
});
