import { revealParts } from './reveal.ts';

// A stand-in a reveal already put in: copy built from revealed text keeps its markers marked.
const STAND_IN = /(⟨[^⟩\n]{1,40}⟩)/u;

/**
 * Text with every character that would not show (bidi controls, zero-width and control
 * characters, long blank runs) drawn as a marked stand-in such as "⟨U+202E⟩". Display only.
 */
export function Marked({ text }: { readonly text: string }) {
  const pieces = revealParts(text).flatMap((part) =>
    part.marker
      ? [part]
      : part.text
          .split(STAND_IN)
          .filter((piece) => piece.length > 0)
          .map((piece) => ({ text: piece, marker: STAND_IN.test(piece) })),
  );
  const nodes = pieces.map((piece, index) =>
    piece.marker ? (
      // Pieces are positional: the same text can repeat, and the list never reorders.
      <span key={index} className="rounded-sm bg-warn-soft px-0.5 text-warn">
        {piece.text}
      </span>
    ) : (
      piece.text
    ),
  );
  return <>{nodes}</>;
}
