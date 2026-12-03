import { describe, expect, it } from 'vitest';

import {
  checkPathShape,
  checkPickedLocation,
  checkProjectsFolder,
  folderNameFor,
  isFilesystemRoot,
  isSameOrInside,
  isSamePath,
  pathRulesFor,
} from './path-safety.ts';

const windows = pathRulesFor('win32');
const mac = pathRulesFor('darwin');
const linux = pathRulesFor('linux');

describe('path comparison on Windows drive paths', () => {
  it.each([
    ['C:\\Users\\Me\\Frisket', 'c:\\users\\me\\frisket', true],
    ['C:\\Users\\Me\\Frisket\\', 'C:/Users/Me/Frisket', true],
    ['C:\\Users\\Me\\Frisket\\a\\..', 'C:\\Users\\Me\\Frisket', true],
    ['C:\\Users\\Me\\Frisket', 'D:\\Users\\Me\\Frisket', false],
  ])('%s is the same as %s: %s', (a, b, same) => {
    expect(isSamePath(windows, a, b)).toBe(same);
  });

  it.each([
    ['C:\\Users\\Me\\Frisket\\ledgerly', 'C:\\Users\\Me\\Frisket', true],
    ['c:\\USERS\\me\\frisket\\Ledgerly', 'C:\\Users\\Me\\Frisket', true],
    ['C:\\Users\\Me\\Frisket', 'C:\\Users\\Me\\Frisket', true],
    ['C:\\Users\\Me\\Frisket2', 'C:\\Users\\Me\\Frisket', false],
    ['C:\\Users\\Me\\Frisket\\..\\Other', 'C:\\Users\\Me\\Frisket', false],
    ['D:\\Frisket\\x', 'C:\\Frisket', false],
    ['C:\\anything', 'C:\\', true],
  ])('%s is inside %s: %s', (child, parent, inside) => {
    expect(isSameOrInside(windows, child, parent)).toBe(inside);
  });
});

describe('path comparison on Windows UNC paths', () => {
  it.each([
    ['\\\\nas\\share\\Frisket\\ledgerly', '\\\\nas\\share\\Frisket', true],
    ['\\\\NAS\\Share\\frisket\\x', '\\\\nas\\share\\Frisket', true],
    ['\\\\nas\\share2\\Frisket\\x', '\\\\nas\\share\\Frisket', false],
    ['\\\\other\\share\\Frisket\\x', '\\\\nas\\share\\Frisket', false],
    ['\\\\nas\\share\\Frisket\\x', 'C:\\Frisket', false],
  ])('%s is inside %s: %s', (child, parent, inside) => {
    expect(isSameOrInside(windows, child, parent)).toBe(inside);
  });

  it('treats a share root as a filesystem root', () => {
    expect(isFilesystemRoot(windows, '\\\\nas\\share\\')).toBe(true);
    expect(isFilesystemRoot(windows, '\\\\nas\\share\\Frisket')).toBe(false);
  });
});

describe('case sensitivity', () => {
  it('ignores case on macOS and Windows, not on Linux', () => {
    expect(isSamePath(mac, '/Users/Me/Frisket', '/users/me/frisket')).toBe(true);
    expect(isSamePath(linux, '/home/me/Frisket', '/home/me/frisket')).toBe(false);
    expect(isSameOrInside(linux, '/home/me/frisket/x', '/home/me/Frisket')).toBe(false);
  });

  it('does not treat a sibling with a shared prefix as inside', () => {
    expect(isSameOrInside(linux, '/home/me/Frisket-old/x', '/home/me/Frisket')).toBe(false);
  });
});

describe('filesystem roots', () => {
  it.each([
    [linux, '/', true],
    [linux, '/home', false],
    [windows, 'C:\\', true],
    [windows, 'c:/', true],
    [windows, 'C:\\Users', false],
  ])('%#: %s is a root: %s', (rules, path, root) => {
    expect(isFilesystemRoot(rules, path)).toBe(root);
  });
});

describe('checkPickedLocation', () => {
  const winInput = {
    home: 'C:\\Users\\Me',
    projectsFolder: 'C:\\Users\\Me\\Documents\\Frisket',
    projectRoots: ['C:\\Users\\Me\\Documents\\Frisket\\alpha', 'D:\\Work\\beta'],
  };
  const codeFor = (target: string) => checkPickedLocation(windows, { ...winInput, target })?.code;

  it.each([
    ['a drive root', 'D:\\'],
    ['the home folder', 'c:\\users\\me'],
    ['the projects folder', 'C:\\Users\\Me\\Documents\\Frisket'],
    ['a parent of the projects folder', 'C:\\Users\\Me\\Documents'],
    ['a parent spelled with ..', 'C:\\Users\\Me\\Documents\\Frisket\\..'],
    ['a share root', '\\\\nas\\share'],
    ['a folder nested in the projects folder', 'C:\\Users\\Me\\Documents\\Frisket\\x\\y'],
    ['a project root', 'c:\\users\\me\\documents\\frisket\\ALPHA'],
    ['the app folder of a project', 'C:\\Users\\Me\\Documents\\Frisket\\alpha\\app\\evil'],
    ['a data folder of a project', 'C:\\Users\\Me\\Documents\\Frisket\\alpha\\.frisket\\proposals'],
    ['a folder inside a project elsewhere', 'D:\\Work\\beta\\app'],
  ])('refuses %s on Windows', (_label, target) => {
    expect(codeFor(target)).toBe('unsafe-location');
  });

  it.each([
    ['a direct new child of the projects folder', 'C:\\Users\\Me\\Documents\\Frisket\\ledgerly'],
    ['a folder on another drive', 'D:\\Work\\ledgerly'],
    ['a sibling of a project', 'D:\\Work\\beta-2'],
    ['a sibling of the projects folder', 'C:\\Users\\Me\\Documents\\Frisket-old'],
  ])('allows %s on Windows', (_label, target) => {
    expect(codeFor(target)).toBeUndefined();
  });

  it('needs no projects folder and no projects', () => {
    expect(
      checkPickedLocation(linux, {
        home: '/home/me',
        projectsFolder: null,
        projectRoots: [],
        target: '/srv/a',
      }),
    ).toBeNull();
  });
});

describe('checkProjectsFolder', () => {
  const projectRoots = ['/home/me/Frisket/alpha'];

  it.each([
    ['a project root', '/home/me/Frisket/alpha', 'unsafe-location'],
    ['a folder inside a project', '/home/me/Frisket/alpha/app', 'unsafe-location'],
    ['the folder holding the projects', '/home/me/Frisket', undefined],
    ['a sibling of a project', '/home/me/Frisket/alpha-2', undefined],
    ['the filesystem root', '/', 'unsafe-location'],
    ['the home folder', '/home/me/', 'unsafe-location'],
    ['a folder in home', '/home/me/Documents', undefined],
  ])('%s: %s', (_label, folder, code) => {
    expect(checkProjectsFolder(linux, { folder, home: '/home/me', projectRoots })?.code).toBe(code);
  });

  it('refuses a drive root and home on Windows', () => {
    const input = { home: 'C:\\Users\\Me', projectRoots: [] };
    expect(checkProjectsFolder(windows, { ...input, folder: 'D:\\' })?.code).toBe(
      'unsafe-location',
    );
    expect(checkProjectsFolder(windows, { ...input, folder: 'c:\\users\\me' })?.code).toBe(
      'unsafe-location',
    );
  });
});

describe('checkPathShape', () => {
  it.each([
    [windows, '\\\\nas\\share\\Frisket', 'unsafe-location'],
    [windows, '//nas/share/Frisket', 'unsafe-location'],
    [windows, '\\\\?\\C:\\Frisket', 'unsafe-location'],
    [windows, '\\??\\C:\\Frisket', 'unsafe-location'],
    [windows, '\\??\\UNC\\nas\\share', 'unsafe-location'],
    [windows, 'C:\\Users\\Me\\Frisket', undefined],
    [mac, 'C:\\Users\\Me\\Frisket', 'unsafe-location'],
    [mac, 'c:/Users/Me', 'unsafe-location'],
    [linux, '\\\\nas\\share\\Frisket', 'unsafe-location'],
    [linux, '/home/me/Frisket', undefined],
    [mac, '/Users/me/C:/x', undefined],
  ])('%#: %s', (rules, path, code) => {
    expect(checkPathShape(rules, path)?.code).toBe(code);
  });
});

describe('folderNameFor', () => {
  it.each([
    ['Ledgerly', 'ledgerly'],
    ['  My  Brand: 2026!  ', 'my-brand-2026'],
    ['Café Crème', 'cafe-creme'],
    ['../../etc/passwd', 'etc-passwd'],
    ['C:\\Windows', 'c-windows'],
    ['日本語', 'project'],
    ['...', 'project'],
    ['CON', 'con-project'],
    ['lpt1', 'lpt1-project'],
    ['a'.repeat(80), 'a'.repeat(60)],
    [`${'a'.repeat(59)} b`, 'a'.repeat(59)],
  ])('%s becomes %s', (name, folder) => {
    expect(folderNameFor(name)).toBe(folder);
  });
});
