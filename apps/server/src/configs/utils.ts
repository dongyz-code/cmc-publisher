import { ROOT } from './env.js';

type PrefixBody = {
  role: 'db';
};

/** 前缀分隔符, 默认下划线 */
const prefixSplitMap: {
  [key in PrefixBody['role']]?: string;
} = {};

/** 前缀处理, 末尾添加下划线 */
function getPrefix(body: PrefixBody) {
  const vals = ['cmc-publisher'];

  if (ROOT.MEDO_ENV !== 'default') {
    vals.push(ROOT.MEDO_ENV);
  }

  vals.push(ROOT.MEDO_PROD ? 'prod' : 'dev');

  if (body.role === 'db') {
    vals.push('');
  }

  return vals
    .map((x) => x.toLowerCase().replace(/[^\w]/g, '_'))
    .join(prefixSplitMap[body.role] ?? '_');
}

export const prefixMap = {
  db: getPrefix({ role: 'db' }),
};

export function logSection(title: string, ...values: unknown[]) {
  console.log(`\n-> ${title}`);
  values.forEach((value) => console.dir(value, { depth: null, colors: true }));
}
