import type { ProposalFile } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { headerPath, parsePatch } from './parse-patch.ts';

/** What `git diff-tree -p --binary --no-renames` wrote for a small turn (real output). */
const PATCH = String.raw`diff --git a/gone.txt b/gone.txt
deleted file mode 100644
index 286c5f5..0000000
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/hero.tsx b/hero.tsx
index a0232e9..cd4e54e 100644
--- a/hero.tsx
+++ b/hero.tsx
@@ -1,2 +1,2 @@
-export const Hero = 1;
-const a = "x";
+export const Hero = 2;
+const a = "x";
\ No newline at end of file
diff --git a/logo.bin b/logo.bin
index 8352675d67aed6625ece79af41c27fdb4ee2e867..c5793f98784f13b7d87422d8fa5b096867553a45 100644
GIT binary patch
literal 3
KcmZSJWC8#H7XS<Z

literal 3
KcmZQzWC8#H2LJ>B

diff --git a/moved.css b/moved.css
deleted file mode 100644
index a2fab4d..0000000
--- a/moved.css
+++ /dev/null
@@ -1,2 +0,0 @@
-old body
-line 2
diff --git a/styles/moved.css b/styles/moved.css
new file mode 100644
index 0000000..a2fab4d
--- /dev/null
+++ b/styles/moved.css
@@ -0,0 +1,2 @@
+old body
+line 2
diff --git "a/\305\274\303\263\305\202w.md" "b/\305\274\303\263\305\202w.md"
new file mode 100644
index 0000000..45b983b
--- /dev/null
+++ "b/\305\274\303\263\305\202w.md"
@@ -0,0 +1 @@
+hi
`;

const FILES: ProposalFile[] = [
  { path: 'gone.txt', change: 'deleted' },
  { path: 'hero.tsx', change: 'modified' },
  { path: 'logo.bin', change: 'modified' },
  { path: 'moved.css', change: 'deleted' },
  { path: 'styles/moved.css', change: 'added' },
  { path: 'żółw.md', change: 'added' },
];

describe('parsePatch', () => {
  it('reads added, removed, modified, renamed and binary files from a real git diff', () => {
    const files = parsePatch(PATCH, FILES);
    expect(
      files.map(({ path, oldPath, change, binary, additions, deletions, missing }) => ({
        path,
        oldPath,
        change,
        binary,
        additions,
        deletions,
        missing,
      })),
    ).toEqual([
      {
        path: 'gone.txt',
        oldPath: null,
        change: 'deleted',
        binary: false,
        additions: 0,
        deletions: 1,
        missing: false,
      },
      {
        path: 'hero.tsx',
        oldPath: null,
        change: 'modified',
        binary: false,
        additions: 2,
        deletions: 2,
        missing: false,
      },
      {
        path: 'logo.bin',
        oldPath: null,
        change: 'modified',
        binary: true,
        additions: 0,
        deletions: 0,
        missing: false,
      },
      {
        path: 'styles/moved.css',
        oldPath: 'moved.css',
        change: 'renamed',
        binary: false,
        additions: 0,
        deletions: 0,
        missing: false,
      },
      {
        path: 'żółw.md',
        oldPath: null,
        change: 'added',
        binary: false,
        additions: 1,
        deletions: 0,
        missing: false,
      },
    ]);
  });

  it('numbers the lines on both sides and marks a missing final newline', () => {
    const hero = parsePatch(PATCH, FILES).find((file) => file.path === 'hero.tsx');
    expect(hero?.hunks[0]?.header).toBe('@@ -1,2 +1,2 @@');
    expect(hero?.hunks[0]?.lines).toEqual([
      {
        kind: 'removed',
        text: 'export const Hero = 1;',
        oldLine: 1,
        newLine: null,
        noNewline: false,
      },
      { kind: 'removed', text: 'const a = "x";', oldLine: 2, newLine: null, noNewline: false },
      {
        kind: 'added',
        text: 'export const Hero = 2;',
        oldLine: null,
        newLine: 1,
        noNewline: false,
      },
      { kind: 'added', text: 'const a = "x";', oldLine: null, newLine: 2, noNewline: true },
    ]);
  });

  it('lists a file the cut patch does not reach as missing, with its change', () => {
    const cut = PATCH.slice(0, PATCH.indexOf('diff --git a/logo.bin'));
    const files = parsePatch(cut, FILES);
    expect(files.filter((file) => file.missing).map(({ path, change }) => [path, change])).toEqual([
      ['logo.bin', 'modified'],
      ['moved.css', 'deleted'],
      ['styles/moved.css', 'added'],
      ['żółw.md', 'added'],
    ]);
  });

  it('pairs a removed and an added file only when their text is the same', () => {
    const files = parsePatch(PATCH.replace('+old body', '+new body'), FILES);
    expect(files.map(({ path, change }) => [path, change])).toContainEqual([
      'moved.css',
      'deleted',
    ]);
    expect(files.map(({ path, change }) => [path, change])).toContainEqual([
      'styles/moved.css',
      'added',
    ]);
  });

  it('reads CRLF patches and an empty patch', () => {
    expect(parsePatch(PATCH.replaceAll('\n', '\r\n'), FILES)[1]?.additions).toBe(2);
    expect(parsePatch('', [{ path: 'a.txt', change: 'added' }])).toMatchObject([
      { path: 'a.txt', missing: true, hunks: [] },
    ]);
  });
});

describe('headerPath', () => {
  it('reads plain paths with spaces and quoted paths with escapes', () => {
    expect(headerPath('diff --git a/my file.txt b/my file.txt')).toBe('my file.txt');
    expect(headerPath('diff --git "a/tab\\there.txt" "b/tab\\there.txt"')).toBe('tab\there.txt');
    expect(headerPath('diff --git a/x')).toBeNull();
  });
});
