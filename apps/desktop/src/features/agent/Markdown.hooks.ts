import { useMemo } from 'react';

import { type Block, parseMarkdownCached } from './markdown-parse.ts';

/**
 * A reply's blocks. A streamed chunk reads only the reply's last section again; the blocks of
 * earlier sections come back as the same objects, so their elements are not drawn again.
 */
export function useMarkdown(text: string): readonly Block[] {
  return useMemo(() => parseMarkdownCached(text), [text]);
}
