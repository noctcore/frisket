import type { ProofDevice } from '@frisket/core';
import { FileCode, MousePointerClick, X } from 'lucide-react';
import type { ReactNode } from 'react';

import { IconButton, Panel } from '../../components/index.ts';
import { deviceIcon } from '../proofs/ProofFrame.tsx';
import type { Selection, SelectionState } from '../selection/selection-store.ts';
import { elementKind, measurement, spokenMeasurement } from '../selection/selection-text.ts';

export interface SelectionSectionProps {
  readonly state: SelectionState;
  /** Shown above the card's content, such as the notice about an out of date selection script. */
  readonly notice?: ReactNode;
  /** Select is on, so a click in a proof picks an element. */
  readonly selecting: boolean;
  /** The proofs on the canvas, in their shown order. */
  readonly devices: readonly ProofDevice[];
  /** Opens the Code view on the selection's file and line. */
  readonly onShowCode: () => void;
  readonly onClear: () => void;
  /**
   * Later parts of the section about the selection, such as the command field and live checks.
   * They show with and without a selection, so the command field can say how to pick one.
   */
  readonly children?: ReactNode;
}

/** The size a proof shows the element at, or why it shows none. */
function SizeValue({ state, device }: { state: SelectionState; device: string }) {
  const rect = state.rects.get(device);
  if (rect === undefined) return <span className="text-ink-2">Measuring…</span>;
  if (rect === null) return <span className="text-ink-2">Not on this page</span>;
  if (rect.width === 0 && rect.height === 0) return <span className="text-ink-2">Hidden</span>;
  return (
    <>
      <span aria-hidden="true">{measurement(rect)}</span>
      <span className="sr-only">{spokenMeasurement(rect)}</span>
    </>
  );
}

/** What the selection is called: its component, or a plain word for its tag. */
function selectionName(selection: Selection): string {
  return selection.component ?? elementKind(selection.tag);
}

/** The one line the live region reads when the selection changes. */
function announcement(selection: Selection | null): string {
  if (selection === null) return '';
  const { file, line } = selection.source;
  return `Selected ${selectionName(selection)}, ${file} line ${String(line)}`;
}

/**
 * The inspector's Selection section: what was picked in the proofs, where its source is, and its
 * size in each proof. With nothing picked it says how to pick something. One polite live region
 * reads each new selection once. On a wide inspector the parts sit side by side.
 */
export function SelectionSection({
  state,
  selecting,
  notice,
  devices,
  onShowCode,
  onClear,
  children,
}: SelectionSectionProps) {
  const { selection } = state;
  if (selection === null) {
    return (
      <SelectionPanel selection={null} onClear={onClear}>
        {notice}
        <div className="flex gap-3 text-sm text-ink-2">
          <MousePointerClick aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <p className="max-w-[60ch]">
            {selecting
              ? 'Click an element in any proof to select it. Its source and size show here, and Escape clears it.'
              : 'Turn on Select to pick an element, then click it in any proof.'}
          </p>
        </div>
        {children}
      </SelectionPanel>
    );
  }
  const where = `${selection.source.file}:${String(selection.source.line)}`;
  const sizes = devices.map((device) => (
    <div key={device.id} className="col-span-2 grid grid-cols-subgrid items-center">
      <dt className="flex items-center gap-1.5 text-ink-2 [&_svg]:size-4 [&_svg]:text-ink-3">
        <span aria-hidden="true">{deviceIcon(device)}</span>
        {device.label}
      </dt>
      <dd className="mono text-ink">
        <SizeValue state={state} device={device.id} />
      </dd>
    </div>
  ));
  return (
    <SelectionPanel selection={selection} onClear={onClear}>
      {notice}
      <div className="grid gap-x-8 gap-y-4 @xl:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-md font-semibold text-ink">
              {selectionName(selection)}
            </span>
            <span className="mono text-ink-2">{`<${selection.tag}>`}</span>
          </p>
          <button
            type="button"
            onClick={onShowCode}
            className="focus-ring group -mx-1 flex min-w-0 items-center gap-1.5 self-start rounded-ctl px-1 py-0.5 text-left hover:bg-surface-2"
          >
            <FileCode aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
            <span className="sr-only">Show in Code: </span>
            <span className="mono break-all text-ink underline decoration-line-2 underline-offset-4 group-hover:decoration-ink-3">
              {where}
            </span>
          </button>
        </div>
        <div>
          <h3 className="mb-1.5 text-sm font-medium text-ink-2">Size</h3>
          <dl className="grid grid-cols-[auto_auto] justify-start gap-x-6 gap-y-1 text-sm">
            {sizes}
          </dl>
        </div>
        {selection.text === '' ? null : (
          <div className="min-w-0">
            <h3 className="mb-1.5 text-sm font-medium text-ink-2">Text</h3>
            <p className="line-clamp-3 text-sm text-ink">{selection.text}</p>
          </div>
        )}
      </div>
      {children}
    </SelectionPanel>
  );
}

/**
 * The section's island. It is the same element with and without a selection, so its live region
 * stays in place and reads each change once.
 */
function SelectionPanel({
  selection,
  onClear,
  children,
}: {
  selection: Selection | null;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <Panel
      title="Selection"
      actions={
        selection === null ? undefined : (
          <IconButton size="sm" label="Clear the selection" icon={<X />} onClick={onClear} />
        )
      }
      flush
      bodyClassName="@container p-4"
    >
      <p role="status" className="sr-only">
        {announcement(selection)}
      </p>
      {children}
    </Panel>
  );
}
