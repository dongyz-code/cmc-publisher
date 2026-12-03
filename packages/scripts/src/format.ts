import { format } from '@m170/scripts';
import { projectDir } from './configs.js';

format({
  cwd: projectDir,
  list: [{}],
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
