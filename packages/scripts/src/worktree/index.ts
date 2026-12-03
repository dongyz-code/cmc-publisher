import { join } from 'node:path';
import { worktree } from '@m170/scripts';
import { projectDir } from '../configs.js';

const REPO_ROOT = projectDir;
const WORKTREE_ROOT = join(REPO_ROOT, '.worktree');

worktree({
  projectDir,
  worktreeRoot: WORKTREE_ROOT,
  links: ['apps/server/.conf', 'apps/server/static'],
});
