import { type RevealedLine, revealParts } from './reveal.ts';

/**
 * Revealed parts, each stand-in drawn as a marked chip. Chips come only from the reveal, never
 * from matching the text, so a literal "⟨…⟩" in a command stays plain.
 */
export function Marked({ parts }: { readonly parts: RevealedLine }) {
  const nodes = parts.map((part, index) =>
    part.marker ? (
      // Parts are positional: the same text can repeat, and the list never reorders.
      <span key={index} className="rounded-sm bg-warn-soft px-0.5 text-warn">
        {part.text}
      </span>
    ) : (
      part.text
    ),
  );
  return <>{nodes}</>;
}

/** Text with every character that would not show drawn as a marked stand-in. Display only. */
export function MarkedText({ text }: { readonly text: string }) {
  return <Marked parts={revealParts(text)} />;
}
