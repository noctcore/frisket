import { cx } from '../../components/cx.ts';
import { CODE_TEXT, CodeFrame } from './CodeFrame.tsx';
import { CopyButton } from './CopyButton.tsx';

/** Past this many lines or characters a block scrolls inside its frame instead of growing. */
const TALL_LINES = 24;
const TALL_CHARS = 3000;

export interface CodeBlockProps {
  readonly text: string;
  /** The fence's language, or empty. */
  readonly lang: string;
}

/**
 * A fenced code block from a reply, with a Copy button. A tall block scrolls within a fixed
 * height and is then a focusable, named region, so the keyboard can scroll it too.
 */
export function CodeBlock({ text, lang }: CodeBlockProps) {
  const label = lang.length === 0 ? 'Code' : lang;
  const tall = text.length > TALL_CHARS || text.split('\n', TALL_LINES + 1).length > TALL_LINES;
  return (
    <CodeFrame
      label={label}
      actions={<CopyButton text={text} what={lang.length === 0 ? 'code' : `${lang} code`} />}
    >
      <pre
        dir="ltr"
        {...(tall ? { tabIndex: 0, role: 'region', 'aria-label': `${label}, scrolls` } : {})}
        className={cx(CODE_TEXT, tall && 'focus-ring focus-inset max-h-96 overflow-y-auto')}
      >
        <code>{text}</code>
      </pre>
    </CodeFrame>
  );
}
