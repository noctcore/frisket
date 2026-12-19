import { type RefObject, useEffect, useRef, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';

export type ProjectFile =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly lines: readonly string[] }
  | { readonly status: 'failed'; readonly message: string };

/** Reads one file of the project through the sidecar's bounded, project confined read. */
export function useProjectFile(
  client: SidecarClient,
  projectId: string,
  path: string,
): ProjectFile {
  const [file, setFile] = useState<{ key: string; file: ProjectFile } | null>(null);
  const key = `${projectId}\n${path}`;
  useEffect(() => {
    let live = true;
    client
      .request('projects.readFile', { projectId, path })
      .then(({ text }) => {
        const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
        if (live) setFile({ key, file: { status: 'ready', lines } });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        if (live) setFile({ key, file: { status: 'failed', message } });
      });
    return () => {
      live = false;
    };
  }, [client, projectId, path, key]);
  return file?.key === key ? file.file : { status: 'loading' };
}

/**
 * The marked line's element; once the file is shown, its scrolling region scrolls the line to the
 * middle. Only that region moves, never the window around it.
 */
export function useMarkedLine(
  ready: boolean,
  line: number | undefined,
): RefObject<HTMLDivElement | null> {
  const marked = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = marked.current;
    const region = row?.parentElement;
    if (!ready || row === null || region === null || region === undefined) return;
    const offset = row.getBoundingClientRect().top - region.getBoundingClientRect().top;
    region.scrollTop += offset - (region.clientHeight - row.clientHeight) / 2;
  }, [ready, line]);
  return marked;
}
