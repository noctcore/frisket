// The two servers a showcase capture needs, started and stopped together:
//   the studio UI   http://127.0.0.1:5407  (apps/desktop's Vite dev server, answering from fixtures)
//   the sample site http://127.0.0.1:5408  (a scratch copy of templates/landing, named Ledgerly)
// The sample site is copied to the OS temp folder and its packages are installed there once
// (needs the network the first time), so the repo never holds a second node_modules.
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STUDIO_PORT = 5407;
export const SITE_PORT = 5408;
export const STUDIO_URL = `http://127.0.0.1:${String(STUDIO_PORT)}`;
const SITE_URL = `http://127.0.0.1:${String(SITE_PORT)}/`;

const root = fileURLToPath(new URL('../../', import.meta.url));
const siteDir = join(tmpdir(), 'frisket-showcase', 'ledgerly');
const NAME_PLACEHOLDER = '__PROJECT_NAME__';
const SITE_NAME = 'Ledgerly';

/** Copy the landing template and write the sample name into it, as a new project would. */
async function prepareSite() {
  await mkdir(siteDir, { recursive: true });
  for (const entry of ['frisket', 'public', 'src']) {
    await rm(join(siteDir, entry), { recursive: true, force: true });
    await cp(join(root, 'templates/landing', entry), join(siteDir, entry), { recursive: true });
  }
  for (const file of [
    'index.html',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'tsconfig.json',
    'vite.config.ts',
  ]) {
    await cp(join(root, 'templates/landing', file), join(siteDir, file));
  }
  for (const file of ['index.html', 'src/site.ts']) {
    const path = join(siteDir, file);
    await writeFile(path, (await readFile(path, 'utf8')).replaceAll(NAME_PLACEHOLDER, SITE_NAME));
  }
  const install = spawnSync(
    'pnpm',
    ['install', '--frozen-lockfile', '--ignore-workspace', '--prefer-offline'],
    { cwd: siteDir, stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (install.status !== 0) throw new Error('installing the sample site failed');
}

function viteBin(from) {
  const manifest = createRequire(join(from, 'package.json')).resolve('vite/package.json');
  return join(dirname(manifest), 'bin', 'vite.js');
}

async function waitFor(url, children) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (children.some((child) => child.exitCode !== null)) throw new Error('a server exited');
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not come up`);
}

/** Start both servers and resolve with a `stop` function once they answer. */
export async function startServers() {
  await prepareSite();
  const quiet = { stdio: 'ignore' };
  const site = spawn(
    process.execPath,
    [viteBin(siteDir), '--host', '127.0.0.1', '--port', String(SITE_PORT), '--strictPort'],
    { cwd: siteDir, env: { ...process.env, FRISKET_STUDIO_ORIGIN: STUDIO_URL }, ...quiet },
  );
  const desktop = join(root, 'apps/desktop');
  const studio = spawn(
    process.execPath,
    [viteBin(desktop), '--port', String(STUDIO_PORT), '--strictPort'],
    { cwd: desktop, ...quiet },
  );
  const children = [site, studio];
  const stop = () => {
    for (const child of children) child.kill();
  };
  process.once('exit', stop);
  try {
    await Promise.all([waitFor(SITE_URL, children), waitFor(`${STUDIO_URL}/`, children)]);
  } catch (error) {
    stop();
    throw error;
  }
  return { stop };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { stop } = await startServers();
  console.log(`studio ${STUDIO_URL}  site ${SITE_URL}  (Ctrl+C to stop)`);
  process.once('SIGINT', () => {
    stop();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    stop();
    process.exit(0);
  });
}
