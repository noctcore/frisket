import type { TurnAttachment } from '../../lib/session-state.ts';

/** The pictures a sent message carried, as the small previews kept with its turn. */
export function SentImages({ attachments }: { readonly attachments: readonly TurnAttachment[] }) {
  if (attachments.length === 0) return null;
  const pictures = attachments.map((attachment, index) => (
    <li key={`${String(index)}:${attachment.name}`}>
      <img
        src={attachment.thumbnail}
        alt={`Attached image: ${attachment.name}`}
        className="size-16 rounded-ctl border border-line bg-surface object-cover"
      />
    </li>
  ));
  return (
    <ul aria-label="Attached images" className="mb-2 flex flex-wrap gap-2">
      {pictures}
    </ul>
  );
}
