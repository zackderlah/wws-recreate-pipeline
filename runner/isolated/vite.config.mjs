// Wrapper: the app's own vite config, unchanged, with envDir pointed at the isolated directory so ww-studio's .env.local is never loaded.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfigFromFile } from 'vite';

const project = path.join(process.env.WWS_ISOLATED_WWS_DIR, 'project');
const envDir = process.env.WWS_ISOLATED_ENV_DIR;
if (!envDir || !process.env.WWS_ISOLATED_WWS_DIR) throw new Error('WWS_ISOLATED_ENV_DIR and WWS_ISOLATED_WWS_DIR are required (set by rehearse.mjs)');
const loaded = await loadConfigFromFile({ command: 'serve', mode: 'isolated' }, path.join(project, 'vite.config.ts'), project, undefined, undefined, 'runner'); // 'runner' loader: no temp file is written next to the (read-only) config
// cacheDir in /tmp: the sandbox mounts the app checkout read-only.
export default { ...loaded.config, root: project, envDir, mode: 'isolated', cacheDir: '/tmp/wws-vite-cache', server: { ...(loaded.config.server ?? {}), host: '127.0.0.1', strictPort: true } };
void pathToFileURL;
