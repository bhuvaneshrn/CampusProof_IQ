// `next start` does not work with `output: "standalone"`. This runs the standalone server instead, after making sure
// it has the static assets and public files it needs (next build leaves them outside the standalone folder).
import { cpSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = process.env.NEXT_DIST_DIR || '.next';
const standalone = path.join(root, dist, 'standalone');
const server = path.join(standalone, 'server.js');

if (!existsSync(server)) {
  console.error(`No standalone build found at ${server}. Run "npm run build" first.`);
  process.exit(1);
}
const copy = (from, to) => { if (existsSync(from)) cpSync(from, to, { recursive: true }); };
copy(path.join(root, dist, 'static'), path.join(standalone, dist, 'static'));
copy(path.join(root, 'public'), path.join(standalone, 'public'));

// Same port as before (5173) and bind every interface, like `next start` did.
const child = spawn(process.execPath, [server], {
  cwd: standalone,
  stdio: 'inherit',
  env: { ...process.env, PORT: '5173', HOSTNAME: '0.0.0.0' },
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
