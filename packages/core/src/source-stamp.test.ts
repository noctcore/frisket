import { describe, expect, it } from 'vitest';

import {
  findStampedElement,
  formatSourceStamp,
  parseSourceStamp,
  type StampableElement,
  stampProjectPath,
} from './index.ts';

describe('parseSourceStamp', () => {
  it('reads the path, line and column', () => {
    expect(parseSourceStamp('src/sections/Hero.tsx:12:7')).toEqual({
      file: 'src/sections/Hero.tsx',
      line: 12,
      column: 7,
    });
  });

  it.each([
    'src/App.tsx:1:1',
    'src/sections/My Section.tsx:40:13',
    'C:\\Users\\Ann Lee\\Sites\\app\\src\\App.tsx:3:5',
    'C:/Users/Ann Lee/Sites/app/src/App.tsx:3:5',
    'src/odd:name:1:2.tsx:999999999:1',
    'src/Żółć.tsx:2:3',
  ])('round trips %s', (value) => {
    const stamp = parseSourceStamp(value) ?? { file: 'missing', line: 1, column: 1 };
    expect(formatSourceStamp(stamp)).toBe(value);
  });

  it('keeps colons in the path by parsing from the right', () => {
    expect(parseSourceStamp('C:\\a:b\\c.tsx:4:2')).toEqual({
      file: 'C:\\a:b\\c.tsx',
      line: 4,
      column: 2,
    });
  });

  it.each([
    '',
    'src/App.tsx',
    'src/App.tsx:3',
    ':3:4',
    'src/App.tsx:0:1',
    'src/App.tsx:1:0',
    'src/App.tsx:01:2',
    'src/App.tsx:-1:2',
    'src/App.tsx:1.5:2',
    'src/App.tsx:1:2 ',
    'src/App.tsx: 1:2',
    'src/App.tsx:1:',
    'src/App.tsx:1234567890:1',
    'src/A\npp.tsx:1:2',
  ])('refuses %j', (value) => {
    expect(parseSourceStamp(value)).toBeNull();
  });
});

describe('stampProjectPath', () => {
  const at = (file: string) => stampProjectPath({ file, line: 1, column: 1 });

  it('places the file inside the app folder', () => {
    expect(at('src/sections/Hero.tsx')).toEqual(['app', 'src', 'sections', 'Hero.tsx']);
    expect(at('src/My Section.tsx')).toEqual(['app', 'src', 'My Section.tsx']);
    // Names that only start like a device are ordinary files.
    expect(at('src/Console.tsx')).toEqual(['app', 'src', 'Console.tsx']);
    expect(at('src/COM10/aux-panel.tsx')).toEqual(['app', 'src', 'COM10', 'aux-panel.tsx']);
    expect(at('src/conference.tsx')).toEqual(['app', 'src', 'conference.tsx']);
    expect(at('src/nul-safe.ts')).toEqual(['app', 'src', 'nul-safe.ts']);
    expect(at('src/COM⁴.tsx')).toEqual(['app', 'src', 'COM⁴.tsx']);
    expect(at('src/con x.tsx')).toEqual(['app', 'src', 'con x.tsx']);
  });

  it('handles a long segment of dots and spaces in linear time', () => {
    const segment = `${'. '.repeat(50_000)}x`;
    expect(segment).toHaveLength(100_001);
    expect(at(`src/${segment}`)).toEqual(['app', 'src', segment]);
    expect(at(`src/CON${'. '.repeat(50_000)}`)).toBeNull();
  });

  it.each([
    ['a leading slash', '/etc/passwd'],
    ['a parent segment', '../../../.ssh/id_rsa'],
    ['a parent segment inside', 'src/../../secret.tsx'],
    ['a current segment', 'src/./App.tsx'],
    ['an empty segment', 'src//App.tsx'],
    ['a trailing slash', 'src/'],
    ['an empty file', ''],
    ['a backslash', 'src\\..\\..\\secret.tsx'],
    ['a Windows path', 'C:\\Users\\Ann\\App.tsx'],
    ['a drive', 'C:/Users/App.tsx'],
    ['a colon', 'src/App.tsx:stream'],
    ['a NUL', 'src/App\0.tsx'],
    ['the CON device', 'src/CON'],
    ['the nul device in lower case', 'src/nul'],
    ['a device with an extension', 'src/aux.tsx'],
    ['a numbered device', 'COM1/App.tsx'],
    ['a printer port with an extension', 'src/Lpt9.txt'],
    ['a device with trailing dots and spaces', 'src/PRN. .'],
    ['a device with an extension and a trailing space', 'src/con.tsx '],
    ['a device with trailing spaces', 'src/NUL  '],
    ['COM0', 'src/COM0'],
    ['LPT0 with an extension', 'src/lpt0.log'],
    ['a superscript COM port', 'src/COM¹'],
    ['a superscript COM port with an extension', 'src/com².tsx'],
    ['a superscript LPT port', 'src/LPT³.txt'],
    ['CONIN$', 'src/CONIN$'],
    ['CONOUT$ with an extension', 'src/conout$.tsx'],
    ['a device with a space before the extension', 'src/CON .txt'],
    ['a device with spaces before the extension', 'src/aux  .tsx'],
  ])('refuses %s', (_label, file) => {
    expect(at(file)).toBeNull();
  });
});

class FakeElement implements StampableElement<FakeElement> {
  private readonly attributes: Record<string, string>;
  readonly parentElement: FakeElement | null;

  constructor(attributes: Record<string, string>, parentElement: FakeElement | null) {
    this.attributes = attributes;
    this.parentElement = parentElement;
  }

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
}

describe('findStampedElement', () => {
  const root = new FakeElement({ 'data-src': 'src/App.tsx:5:5' }, null);
  const card = new FakeElement({ 'data-src': 'src/Card.tsx:3:5', 'data-component': 'Card' }, root);
  const thirdParty = new FakeElement({ class: 'widget' }, card);
  const broken = new FakeElement({ 'data-src': 'not a stamp' }, thirdParty);

  it('returns the element itself when it is stamped', () => {
    expect(findStampedElement(card)).toEqual({
      element: card,
      stamp: { file: 'src/Card.tsx', line: 3, column: 5 },
      component: 'Card',
    });
  });

  it('falls back to the nearest stamped ancestor, skipping malformed stamps', () => {
    expect(findStampedElement(broken)?.element).toBe(card);
    expect(findStampedElement(thirdParty)?.element).toBe(card);
  });

  it('reports no component on a plain host element', () => {
    expect(findStampedElement(root)?.component).toBeNull();
  });

  it('returns null when nothing up the tree is stamped', () => {
    expect(findStampedElement(new FakeElement({}, null))).toBeNull();
    expect(findStampedElement(null)).toBeNull();
  });
});
