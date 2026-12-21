import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { shellPaths, shellStaysInside } from './shell-scope.ts';

const ROOT = resolve('/work/site');

const INSIDE = [
  'ls',
  'ls -la',
  'ls -la src',
  'ls -R',
  'ls -lR .',
  'ls .',
  'ls ',
  'ls app/node_modules',
  'pwd',
  'cat src/a.tsx',
  'cat -n src/a.tsx',
  'cat ./src/a.tsx',
  'cat @x',
  'cat %x',
  'cat +x',
  'cat a,b',
  'head src/a.tsx',
  'tail src/a.tsx',
  'wc -l src/a.tsx',
  'wc -l x',
];

/** Commands that change files: they go through the file tools and proposals, so they ask. */
const CHANGES = [
  'mkdir -p src/sections',
  'mkdir -p evil/objects evil/refs',
  'touch src/sections/Hero.tsx',
  'rm src/old.tsx',
  'rm -rf src/old',
  'mv src/a.tsx src/b.tsx',
  'cp -r src/a src/b',
  // The merge gate's second pass: folder moves that would swap the dev server's plugins.
  'rm -rf .',
  'rm -rf ./',
  'rm -r app',
  'rm -r app/frisket',
  'rm -r app/frisket/',
  'mv app x',
  'mv stage/frisket app',
  'mv stage/frisket app/frisket',
  'cp -r src .git',
  'cp -r src .GIT.',
  'rm -rf node_modules/..',
  'mv package.json x',
  'mv x package.json',
  'cp x app/frisket/overlay.ts',
  'rm -rfR app',
  'rm -fr app',
  'cp -rR a b',
  'mv -f a b',
  'rm -- -x',
  'rm -- ../x',
  'rm ../proj/x',
  'rm ../proj',
  'mv x app/PACKAGE.JSON',
  'mv x app/package.json.',
  'mv x app/PACKAG~1.JSO',
  'mv x app/VITECO~1.TS',
  'mv x .git.',
  'mv x GIT~1',
  'rm -r x/..',
  'rm -',
  'touch -',
  'mkdir -p a/b/../../..',
  'cp a .',
  'cp a ./',
  'mv a ..',
  ' rm -r app',
  'rm -r -- app',
  'rm -rf .frisket',
];

/** The exploit strings from the merge gate, then the rest of what must ask. */
const ASKS = [
  // Flag values glued to short flags, and long flags.
  'cp -t/Users/me/.config/fish/conf.d evil.fish',
  'mv -t/tmp src',
  'cp --target-directory=/tmp src',
  'grep -f/etc/passwd x .',
  'git ls-files -X/etc/passwd',
  'git diff -O/etc/orderfile',
  'cp -S/tmp/x a b',
  'cp -t{..,x} a',
  'ls --all',
  'head -n 5 src/a.tsx',
  'head -5 src/a.tsx',
  'rm -rf --no-preserve-root src',
  'touch -r /etc/passwd src/a',
  'touch -d tomorrow src/a',
  // Brace expansion, globs and dot globs.
  'cat {..,x}/{..,x}/.ssh/id_rsa',
  'grep -r token {..,.}',
  'cat .[.]/secret',
  'cat .*/secret',
  'cat .g*/config',
  'rm -rf *',
  'cat src/?.tsx',
  // Git in any form: a crafted repository config runs programs.
  'cd evil && git status',
  'git status',
  'git diff -- src/a.tsx',
  'git log',
  'git -C .. status',
  'git commit -m x',
  // Chains, pipes, redirections and changed folders.
  'echo "[core]" > evil/config',
  'echo x > evil/HEAD',
  'cat a > {..,x}/f',
  'cd Library && rm -r Preferences',
  'cd nothere; rm -r ../victim',
  'cd nothere || rm -r ../victim',
  'cd src | rm -r ../victim',
  'cd src | echo x > ../victim.txt',
  'cd nothere; cat ../../.ssh/id_rsa',
  'cd a/b; cp x ../../../out',
  'cd src',
  'ls src && ls',
  'cat src/a.tsx | wc -l',
  'echo hi > notes.txt',
  'ls src 2>/dev/null',
  'ls src 2>&1',
  'ls src < x',
  'ls & ls',
  'ls src\nrm -rf /',
  'ls src\rrm -rf /',
  // Commands that are not on the list.
  'tree -R -a -H x -o 00Tree.html',
  'echo hi',
  'grep -rn hero src',
  'find src -name x',
  'find . -delete',
  'stat src',
  'diff src/a src/b',
  'sed -i s/a/b/ src/a.tsx',
  'pnpm install',
  'npm run build',
  'curl https://example.com',
  'xargs rm',
  'ls | sh',
  'FOO=1 ls',
  'env ls',
  'command ls',
  // Odd whitespace and characters.
  'cat\fx',
  'cat \u000b/etc/passwd',
  'ls\tsrc',
  'cat src/\u00e9.tsx',
  'cat src/a\u200b.tsx',
  'ls "src"',
  "ls 'src'",
  'ls src\\',
  'cat src/a.tsx #x',
  'ls !x',
  'cat src/(a)',
  'echo $HOME',
  'echo `whoami`',
  'cat <(ls)',
  'ls ~',
  'cat ~/x',
  // Paths outside, absolute, protected or the project itself.
  '',
  'cat',
  'pwd src',
  'cat -- ../x',
  'cat ../proj/../x',
  'cat ..',
  'ls ..',
  'cat -',
  'tail -f x',
  'head -c1 x',
  'cat C:x',
  'cat c:/x',
  'cat ../other/secret',
  'cat /etc/passwd',
  'cat C:/Users/me/x',
  `cat ${resolve(ROOT, 'src/a.tsx').replaceAll('\\', '/')}`,
  'rm -rf .',
  'rm -rf src/..',
  'rm -rf ..',
  'cp -r . src/copy',
  'mv src ..',
  'rm -rf .git',
  'cat .git/config',
  'cat .frisket/state.json',
  'cat .GIT./config',
  'cat GIT~1/config',
  'touch .git/hooks/pre-commit',
];

describe('shellStaysInside', () => {
  it('lets one plain read-only command on paths inside the project through', () => {
    expect(INSIDE.filter((command) => !shellStaysInside(command, ROOT))).toEqual([]);
  });

  it('asks for everything else, the merge gate exploits included', () => {
    expect(ASKS.filter((command) => shellStaysInside(command, ROOT))).toEqual([]);
  });

  it('asks for every command that changes files', () => {
    expect(CHANGES.filter((command) => shellStaysInside(command, ROOT))).toEqual([]);
  });

  it('hands back the paths the command names, resolved against the project', () => {
    expect(shellPaths('cat src/a src/b', ROOT)).toEqual([
      resolve(ROOT, 'src/a'),
      resolve(ROOT, 'src/b'),
    ]);
    expect(shellPaths('ls', ROOT)).toEqual([]);
  });
});
