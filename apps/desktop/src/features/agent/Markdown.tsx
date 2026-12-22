import { ArrowUpRight } from 'lucide-react';
import { memo, type ReactNode } from 'react';

import { cx } from '../../components/cx.ts';
import { openExternal } from '../../lib/open-external.ts';
import { CodeBlock } from './CodeBlock.tsx';
import { useMarkdown } from './Markdown.hooks.ts';
import { type Align, type Block, type Inline, inlineText } from './markdown-parse.ts';

/** The caret at the end of text still streaming in; decorative, the live region reads the turn. */
function Caret() {
  return <span aria-hidden="true" className="stream-caret" />;
}

/**
 * A link from a reply. It carries no address in the page (a span with the link role, not an
 * anchor), so neither a click, a middle click nor the webview's own context menu can take the
 * app window to it: only an https address opens, in the system browser, on a click or Enter. It
 * flows with the line like any text. The host shows beside the words (unless they already name
 * it) and the full address is in the title, so it is plain where it goes. Any other target (a
 * relative path, mailto, javascript and the like) shows its words as plain text.
 */
function ReplyLink({
  href,
  label,
  children,
}: {
  readonly href: string | null;
  readonly label: string;
  readonly children: ReactNode;
}) {
  if (href === null) return <span>{children}</span>;
  const host = new URL(href).host;
  const open = () => {
    // The native side refuses anything but https; a refusal leaves the page as it is.
    openExternal(href).catch(() => undefined);
  };
  return (
    <span
      role="link"
      tabIndex={0}
      title={href}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        open();
      }}
      className="focus-ring cursor-pointer rounded-sm wrap-anywhere text-ink"
    >
      <span className="underline decoration-ctl underline-offset-2 hover:decoration-ink">
        {children}
      </span>
      {label.includes(host) ? null : <span className="ml-1 text-sm text-ink-3">{host}</span>}
      <ArrowUpRight aria-hidden="true" className="ml-px inline size-3 align-[-1px] text-ink-3" />
      <span className="sr-only"> (opens in your browser)</span>
    </span>
  );
}

function InlineNodes({ nodes }: { readonly nodes: readonly Inline[] }) {
  const out = nodes.map((node, index) => {
    // Nodes are positional: the same text can repeat, and the list never reorders.
    switch (node.kind) {
      case 'text':
        return node.text;
      case 'break':
        return <br key={index} />;
      case 'code':
        return (
          <code
            key={index}
            className="rounded-sm bg-surface-3 px-1 py-px wrap-anywhere text-ink [unicode-bidi:isolate]"
          >
            {node.text}
          </code>
        );
      case 'strong':
        return (
          <strong key={index} className="font-semibold">
            <InlineNodes nodes={node.children} />
          </strong>
        );
      case 'em':
        return (
          <em key={index}>
            <InlineNodes nodes={node.children} />
          </em>
        );
      case 'del':
        return (
          <del key={index} className="text-ink-3">
            <InlineNodes nodes={node.children} />
          </del>
        );
      case 'link':
        return (
          <ReplyLink key={index} href={node.href} label={inlineText(node.children)}>
            <InlineNodes nodes={node.children} />
          </ReplyLink>
        );
    }
  });
  return <>{out}</>;
}

const ALIGN: Record<Exclude<Align, null>, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

function Table({ block }: { readonly block: Extract<Block, { kind: 'table' }> }) {
  const align = (column: number) => {
    const value = block.align[column] ?? null;
    return value === null ? 'text-left' : ALIGN[value];
  };
  const head = block.header.map((cell, column) => (
    <th
      key={column}
      scope="col"
      className={cx('px-2.5 py-1.5 align-bottom font-medium text-ink', align(column))}
    >
      <InlineNodes nodes={cell} />
    </th>
  ));
  const rows = block.rows.map((row, index) => {
    const cells = row.map((cell, column) => (
      <td key={column} className={cx('px-2.5 py-1.5 align-top text-ink-2', align(column))}>
        <InlineNodes nodes={cell} />
      </td>
    ));
    return (
      <tr key={index} className="border-t border-line">
        {cells}
      </tr>
    );
  });
  return (
    <div className="min-w-0 overflow-hidden rounded-node border border-line">
      <table className="w-full table-fixed border-collapse text-sm wrap-anywhere">
        <thead className="bg-surface-2">
          <tr>{head}</tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

/** Prose keeps a readable measure; code and tables use the column's full width. */
const PROSE = 'max-w-[72ch] wrap-anywhere text-md text-ink';
const HEADING_CLASS = 'max-w-[72ch] wrap-anywhere text-ink';

/** One block; memoised, so a block that did not change while a reply streams is not redrawn. */
const BlockNode = memo(function BlockNode({
  block,
  trailing,
}: {
  readonly block: Block;
  readonly trailing: ReactNode;
}) {
  switch (block.kind) {
    case 'paragraph':
      return (
        <p className={PROSE}>
          <InlineNodes nodes={block.inline} />
          {trailing}
        </p>
      );
    case 'heading': {
      const inner = (
        <>
          <InlineNodes nodes={block.inline} />
          {trailing}
        </>
      );
      // The turn is an h3 ("Agent"), so a reply's own headings start one level below it.
      if (block.level <= 2)
        return <h4 className={cx(HEADING_CLASS, 'mt-1 text-md font-semibold')}>{inner}</h4>;
      if (block.level === 3)
        return <h5 className={cx(HEADING_CLASS, 'mt-1 text-md font-medium')}>{inner}</h5>;
      return <h6 className={cx(HEADING_CLASS, 'text-sm font-semibold text-ink-2')}>{inner}</h6>;
    }
    case 'code':
      return <CodeBlock text={block.text} lang={block.lang} />;
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index} className="pl-1 marker:text-ink-3">
          <Blocks blocks={item} gap="gap-1.5" />
        </li>
      ));
      return block.ordered ? (
        <ol start={block.start} className="flex max-w-[72ch] list-decimal flex-col gap-1.5 pl-5">
          {items}
        </ol>
      ) : (
        <ul className="flex max-w-[72ch] list-disc flex-col gap-1.5 pl-5">{items}</ul>
      );
    }
    case 'quote':
      return (
        <blockquote className="max-w-[72ch] border-l border-line-2 pl-3 text-ink-2">
          <Blocks blocks={block.blocks} gap="gap-2" />
        </blockquote>
      );
    case 'rule':
      return <hr className="border-line" />;
    case 'table':
      return <Table block={block} />;
  }
});

function Blocks({
  blocks,
  gap,
  trailing = null,
}: {
  readonly blocks: readonly Block[];
  readonly gap: string;
  readonly trailing?: ReactNode;
}) {
  const last = blocks.length - 1;
  const nodes = blocks.map((block, index) => (
    <BlockNode key={index} block={block} trailing={index === last ? trailing : null} />
  ));
  return <div className={cx('flex min-w-0 flex-col', gap)}>{nodes}</div>;
}

export interface MarkdownProps {
  readonly text: string;
  /** The text is still streaming in: a caret follows its last words. */
  readonly streaming?: boolean;
}

/**
 * A reply drawn from Markdown. Everything is built as React elements from parsed data, never
 * set as HTML, so a tag in a reply shows as the text it is.
 */
export function Markdown({ text, streaming = false }: MarkdownProps) {
  const blocks = useMarkdown(text);
  return (
    <div className="min-w-0">
      <Blocks blocks={blocks} gap="gap-3" trailing={streaming ? <Caret /> : null} />
    </div>
  );
}
