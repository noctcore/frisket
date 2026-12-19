import { FileCode } from 'lucide-react';

import { cx } from '../../components/cx.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useMarkedLine, useProjectFile } from './CodeView.hooks.ts';

/**
 * What the Code view shows: a file of the project, relative to its root, and optionally the line
 * to bring into view. Until selection lands, the workspace passes the page's entry component;
 * the selection will pass its source file and line.
 */
export interface CodeTarget {
  readonly path: string;
  readonly line?: number;
}

/** The file the Code view opens when nothing is selected: the landing page's entry component. */
export const DEFAULT_CODE_TARGET: CodeTarget = { path: 'app/src/App.tsx' };

export interface CodeViewProps {
  readonly client: SidecarClient;
  readonly projectId: string;
  readonly target: CodeTarget;
}

/** A project file, read only, with line numbers. */
export function CodeView({ client, projectId, target }: CodeViewProps) {
  const file = useProjectFile(client, projectId, target.path);
  const marked = useMarkedLine(file.status === 'ready', target.line);

  let body;
  if (file.status === 'loading') {
    body = <p className="px-4 py-6 text-sm text-ink-2">Reading the file…</p>;
  } else if (file.status === 'failed') {
    body = (
      <p role="alert" className="px-4 py-6 text-sm text-ink">
        This file cannot be shown. {file.message}
      </p>
    );
  } else {
    const digits = String(file.lines.length).length;
    const rows = file.lines.map((line, index) => {
      const number = index + 1;
      const current = number === target.line;
      return (
        <div
          key={number}
          ref={current ? marked : undefined}
          aria-current={current ? 'location' : undefined}
          className={cx(
            'flex min-w-max gap-4 pr-4',
            current && 'bg-accent-soft outline outline-1 -outline-offset-1 outline-accent',
          )}
        >
          <span
            aria-hidden="true"
            className="select-none pl-4 text-right text-ink-3"
            style={{ minWidth: `${String(digits + 3)}ch` }}
          >
            {number}
          </span>
          <span className="whitespace-pre text-ink">{line === '' ? ' ' : line}</span>
        </div>
      );
    });
    body = (
      <div
        className="mono min-h-0 flex-1 overflow-auto py-3 text-mono leading-6"
        tabIndex={0}
        role="region"
        aria-label={`Contents of ${target.path}`}
      >
        {rows}
      </div>
    );
  }

  return (
    <section
      aria-label="Code"
      className="flex max-h-[calc(100dvh-140px)] min-h-0 flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-panel"
    >
      <header className="flex min-h-11 items-center gap-2 border-b border-line px-4">
        <FileCode aria-hidden="true" className="size-4 text-ink-3" />
        <h2 className="mono truncate text-mono text-ink">{target.path}</h2>
        <span className="ml-auto text-xs text-ink-3">Read only</span>
      </header>
      {body}
    </section>
  );
}
