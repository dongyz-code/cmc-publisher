import { join } from 'node:path';
import { turboPrune } from '@m170/scripts';
import { run } from '@m170/utils/node';
import { projectDir } from '../configs.js';

run(async () => {
  type Item = Parameters<typeof turboPrune>[0]['items'][number];

  const items: Item[] = [
    {
      pkg: '@repo/server',
      model: join(projectDir, 'docker/server-model.Dockerfile'),
      cmds: [
        {
          target: join(projectDir, 'docker/server.Dockerfile'),
          cmd: [
            'node',
            '--max-old-space-size=16000',
            'apps/server/build/index.js',
          ],
        },
      ],
      pnpmInstallRewrite: {
        helper: {
          mountSecret: ['npm_token_cnb_medomino'],
          map: {
            '//npm.cnb.cool/medomino/:_authToken': 'npm_token_cnb_medomino',
          },
        },
      },
    },
  ];

  await turboPrune({
    projectDir,
    dockerTempDir: join(projectDir, 'docker/_temp'),
    items,
  });
});
