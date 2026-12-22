import type { ModelDescriptor } from '@frisket/contracts';
import { ChevronDown } from 'lucide-react';
import { useId } from 'react';

/** The model chip's inputs: the provider's models, the one in use, and whether it can still change. */
export interface ModelPickerProps {
  readonly models: readonly ModelDescriptor[];
  readonly model: string | null;
  readonly locked: boolean;
  readonly onChange: (model: string) => void;
  /** The list is on its way: the chip is held still and says so, instead of showing a guess. */
  readonly loading?: boolean;
  /** Replaces the hint on a locked chip. */
  readonly lockedHint?: string;
  /** Extra classes for the select, e.g. a minimum width so a changing name never shifts its row. */
  readonly className?: string;
  /** Id of a visible label for the chip; without one it is named "Model". */
  readonly labelledBy?: string;
  /** Text beside the chip that says why it is held still or when a change applies. */
  readonly note?: string | null;
}

/**
 * The model chip, shared by the composer and the Home prompt. With no list (still loading, or it
 * failed) it offers only the model in use, or the provider's default, so sending always works.
 */
export function ModelPicker({
  models,
  model,
  locked,
  onChange,
  loading = false,
  lockedHint = 'Start a new chat to change the model',
  className = '',
  labelledBy,
  note = null,
}: ModelPickerProps) {
  const noteId = useId();
  const options =
    models.length > 0
      ? models
      : [
          loading
            ? { id: '', displayName: 'Loading models', isDefault: false }
            : { id: model ?? 'default', displayName: model ?? 'Default model', isDefault: true },
        ];
  const optionList = options.map((entry) => (
    <option key={entry.id} value={entry.id}>
      {entry.displayName}
    </option>
  ));
  const disabled = locked || loading;
  return (
    <>
      <label className="relative inline-flex">
        {labelledBy === undefined ? <span className="sr-only">Model</span> : null}
        <select
          value={model ?? options[0]?.id}
          disabled={disabled}
          aria-busy={loading || undefined}
          aria-labelledby={labelledBy}
          aria-describedby={note === null ? undefined : noteId}
          title={locked ? lockedHint : undefined}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className={`press focus-ring h-7 max-w-full appearance-none rounded-pill border border-line-2 bg-surface pl-3 pr-7 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink disabled:cursor-default disabled:text-ink-3 disabled:hover:bg-surface disabled:hover:text-ink-3 ${className}`}
        >
          {optionList}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-ink-3"
        />
      </label>
      {note === null ? null : (
        <span id={noteId} className="order-last basis-full text-xs leading-snug text-ink-3">
          {note}
        </span>
      )}
    </>
  );
}
