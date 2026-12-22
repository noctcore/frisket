import { useMemo } from 'react';

import { type Block, parseMarkdown } from './markdown-parse.ts';

/** A reply's blocks, read again only when its text changes (each streamed chunk does). */
export function useMarkdown(text: string): readonly Block[] {
  return useMemo(() => parseMarkdown(text), [text]);
}
