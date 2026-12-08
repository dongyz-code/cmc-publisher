const path = require('node:path');

/** 常驻进程。入口是编译结果，改代码后先 pnpm build，再 pnpm pm2:restart。 */
module.exports = {
  apps: [
    {
      name: 'cmc-publisher',
      cwd: __dirname,
      script: path.join(__dirname, 'apps/server/build/index.js'),
      interpreter: 'node',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      vizion: false,
      max_restarts: 20,
      exp_backoff_restart_delay: 200,
      kill_timeout: 8000,
      max_memory_restart: '1024M',
      time: true,
      env: {
        NODE_ENV: 'production',
        // 本机 HTTP 用 PROD=0。前面有 HTTPS 时启动前设置 PROD=1。
        PROD: process.env.PROD || '0',
        PORT: process.env.PORT || '3090',
        PUBLISHER_HOST: process.env.PUBLISHER_HOST || '0.0.0.0',
      },
    },
  ],
};
