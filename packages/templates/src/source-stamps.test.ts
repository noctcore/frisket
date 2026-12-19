/**
 * The template's source stamp transform, run directly so the gate covers it on every OS. `vite`
 * and `magic-string` resolve to this package's copies, pinned to the template's versions
 * (`vitest.config.ts`). The template smoke test also checks the stamps on the real rendered page.
 */
import { describe, expect, it, vi } from 'vitest';

import { appRelativePath, stampSource, transformModule } from '#landing-plugins';

const stamp = (code: string) =>
  stampSource(code, '/app/src/Sample.tsx', 'src/Sample.tsx')?.toString() ?? null;

describe('stampSource', () => {
  it('stamps host elements at their line and column and names component roots', () => {
    const code = [
      'export function Card() {',
      '  return (',
      '    <article className="card">',
      '      <h2>Title</h2>',
      '      <Icon />',
      '    </article>',
      '  );',
      '}',
    ].join('\n');
    const out = stamp(code);
    expect(out).toContain(
      '<article data-src={"src/Sample.tsx:3:5"} data-component={"Card"} className="card">',
    );
    expect(out).toContain('<h2 data-src={"src/Sample.tsx:4:7"}>');
    expect(out).toContain('<Icon />');
  });

  it('counts columns in UTF-16 units after multi-byte text on the same line', () => {
    const out = stamp("const a = 'Żółć 😀'; const b = <i />;");
    // 'Żółć 😀' is 7 UTF-16 units (the emoji is a surrogate pair), so `<i` starts at column 32.
    expect(out).toContain('<i data-src={"src/Sample.tsx:1:32"} />');
  });

  it('counts lines and columns the same with CRLF line ends', () => {
    const out = stamp('const a = 1;\r\nconst b = (\r\n  <p>text</p>\r\n);');
    expect(out).toContain('<p data-src={"src/Sample.tsx:3:3"}>');
  });

  it('names only the elements a component returns', () => {
    const out = stamp(
      [
        'export function Hero() {',
        '  const icon = <svg />;',
        '  return <div>{icon}</div>;',
        '}',
      ].join('\n'),
    );
    expect(out).toContain('<svg data-src={"src/Sample.tsx:2:16"} />');
    expect(out).toContain('<div data-src={"src/Sample.tsx:3:10"} data-component={"Hero"}>');
  });

  it('follows conditionals, logical operators, parentheses, casts and fragments', () => {
    const out = stamp(
      [
        'export const Card = memo(function ({ on }) {',
        '  return on ? <article><motion.div><b /></motion.div></article> : <p data-src="kept" />;',
        '});',
        'const Row = forwardRef((props, ref) => <>{[1].map((n) => <li key={n} />)}<hr /></>);',
        'function Note({ show }) { return show && ((<aside />) as unknown); }',
        'function Tip() { return <>{true ? <em /> : null}</>; }',
        'function helper() { return <span title={<i />} />; }',
      ].join('\n'),
    );
    for (const part of [
      '<article data-src={"src/Sample.tsx:2:15"} data-component={"Card"}>',
      '<motion.div>',
      '<b data-src={"src/Sample.tsx:2:36"} />',
      '<p data-component={"Card"} data-src="kept" />',
      '<li data-src={"src/Sample.tsx:4:58"} key={n} />',
      '<hr data-src={"src/Sample.tsx:4:74"} data-component={"Row"} />',
      '<aside data-src={"src/Sample.tsx:5:44"} data-component={"Note"} />',
      '<em data-src={"src/Sample.tsx:6:35"} data-component={"Tip"} />',
      '<span data-src={"src/Sample.tsx:7:28"} title={<i data-src={"src/Sample.tsx:7:41"} />} />',
    ]) {
      expect(out).toContain(part);
    }
  });

  it('leaves a module without host elements or with a syntax error alone', () => {
    expect(stamp('export const x = 1;')).toBeNull();
    expect(stamp('export const Hero = () => <Section />;')).toBeNull();
    expect(stamp('export const x = <div>;')).toBeNull();
  });
});

describe('appRelativePath', () => {
  it('keeps the app own JSX modules, relative with forward slashes', () => {
    expect(appRelativePath('/p/app/src/App.tsx', '/p/app')).toBe('src/App.tsx');
    expect(appRelativePath('/p/app/src/App.tsx?v=1', '/p/app/')).toBe('src/App.tsx');
    expect(appRelativePath('/p/app/src/a.jsx', '/p/app')).toBe('src/a.jsx');
  });

  it('skips other files, dependencies and files outside the app', () => {
    expect(appRelativePath('/p/app/src/site.ts', '/p/app')).toBeNull();
    expect(appRelativePath('/p/app/node_modules/x/a.jsx', '/p/app')).toBeNull();
    expect(appRelativePath('/p/application/src/App.tsx', '/p/app')).toBeNull();
    expect(appRelativePath('/elsewhere/App.tsx', '/p/app')).toBeNull();
  });

  it('matches a Windows root and module id that differ in drive case and slashes', () => {
    expect(appRelativePath('C:/Users/Ann/app/src/App.tsx', 'c:\\Users\\Ann\\app')).toBe(
      'src/App.tsx',
    );
    expect(appRelativePath('c:\\Users\\Ann\\app\\src\\App.tsx', 'C:/Users/Ann/app')).toBe(
      'src/App.tsx',
    );
  });
});

describe('transformModule', () => {
  const code = 'export const A = () => <div />;';

  it('returns the stamped code with a source map', () => {
    const result = transformModule(code, '/p/app/src/A.tsx', '/p/app', () => undefined);
    expect(result?.code).toContain('data-src={"src/A.tsx:1:24"}');
    expect(result?.map.mappings).not.toBe('');
  });

  it('serves the module unstamped with a warning when stamping throws', () => {
    const warn = vi.fn();
    const result = transformModule(code, '/p/app/src/A.tsx', '/p/app', warn, () => {
      throw new Error('parser crashed');
    });
    expect(result).toBeNull();
    expect(warn).toHaveBeenCalledWith('source stamps skipped for src/A.tsx: parser crashed');
  });
});
