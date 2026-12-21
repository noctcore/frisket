import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { shellStaysInside } from './shell-scope.ts';

const ROOT = resolve('/work/site');

const INSIDE = [
  'ls',
  'ls -la src',
  'cat src/a.tsx | wc -l',
  'grep -rn "hero title" src',
  'cd app && ls src',
  'mkdir -p src/sections && touch src/sections/Hero.tsx',
  'rm src/old.tsx',
  'mv src/a.tsx src/b.tsx',
  'echo hi > notes.txt',
  'find src -name "*.tsx"',
  'git status',
  'git diff -- src/a.tsx',
  'ls src 2>/dev/null',
  'ls src 2>&1 | head -5',
  // An absolute path inside the project, written with forward slashes as Git Bash takes it.
  `cat ${resolve(ROOT, 'src/a.tsx').replaceAll('\\', '/')}`,
];

const OUTSIDE = [
  '',
  'pnpm install',
  'npm run build',
  'curl https://example.com',
  'cat ../other/secret',
  'cat /etc/passwd',
  'ls ~',
  'cat ~/x',
  'cd .. && ls',
  'cd',
  'cd -',
  'echo $HOME',
  'echo `whoami`',
  'cat <(ls)',
  'ls & ls',
  'ls src\nrm -rf /',
  'cat C:\\Users\\me\\x',
  'cat /c/Users/me/x',
  'rm -rf .',
  'rm -rf src/..',
  'rm -rf *',
  'rm -rf .git',
  'cat .frisket/state.json',
  'echo x > .git/hooks/pre-commit',
  'echo x > ../out.txt',
  'find . -delete',
  'find . -exec rm {} ;',
  'sed -i s/a/b/ src/a.tsx',
  'git -C .. status',
  'git commit -m x',
  'git diff --output=/tmp/x',
  'git diff --ext-diff',
  'ls "unclosed',
  'FOO=1 ls',
  'grep --file=/etc/passwd src',
  'xargs rm',
  'ls | sh',
];

describe('shellStaysInside', () => {
  it('lets commands that stay inside the project through', () => {
    expect(INSIDE.filter((command) => !shellStaysInside(command, ROOT))).toEqual([]);
  });

  it('holds back everything that may reach outside or is not plainly read', () => {
    expect(OUTSIDE.filter((command) => shellStaysInside(command, ROOT))).toEqual([]);
  });
});
