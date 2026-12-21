import { Check, CircleAlert, Eye, TriangleAlert, Undo2, WrapText } from 'lucide-react';
import { type ReactNode, useId } from 'react';

import { Button } from '../../components/index.ts';
import { cx } from '../../components/cx.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { plural } from './diff-limits.ts';
import { Counts, DiffView } from './DiffView.tsx';
import { ProposalNoteLine } from './ProposalChat.tsx';

import { useProposalPanel } from './ProposalPanel.hooks.ts';

/** A pressed toggle: a quiet neutral fill and border, so it never reads as keyboard focus. */
const PRESSED = 'aria-pressed:border-ink aria-pressed:bg-surface-3 aria-pressed:text-ink';

/**
 * The files a refused Discard names. The sidecar's message leads with its own sentence, which
 * the panel already says in plain words, so only the list after it is shown.
 */
function editedFiles(message: string): string {
  const colon = message.indexOf(': ');
  return colon === -1 ? message : message.slice(colon + 2);
}

export interface ProposalPanelProps {
  readonly client: SidecarClient;
  readonly projectId: string;
  readonly className?: string;
}

/** A note above the actions, with an icon and words; never colour alone. */
function Notice({
  tone,
  children,
}: {
  readonly tone: 'info' | 'warn' | 'fail';
  readonly children: ReactNode;
}) {
  const Icon = tone === 'info' ? Eye : tone === 'warn' ? TriangleAlert : CircleAlert;
  return (
    <p
      className={cx(
        'flex items-start gap-2 text-sm',
        tone === 'fail' ? 'text-fail' : tone === 'warn' ? 'text-ink' : 'text-ink-2',
      )}
    >
      <Icon
        aria-hidden="true"
        className={cx('mt-0.5 size-4 shrink-0', tone === 'warn' ? 'text-warn' : undefined)}
      />
      <span className="wrap-anywhere min-w-0">{children}</span>
    </p>
  );
}

/**
 * The proposal: what the agent's last turn changed, as a unified diff, with Apply (the one
 * primary action), Compare and Discard. The change is already on disk while it waits, so the
 * proofs show it; Compare switches the files to the pre-turn state and back, and the proofs
 * follow through the dev server's hot reload. Discard never writes over edits made after the
 * turn without asking first.
 */
export function ProposalPanel({ client, projectId, className }: ProposalPanelProps) {
  const {
    proposals,
    files,
    view,
    pending,
    canApply,
    shortcut,
    lastNote,
    lastNoteItem,
    discardRef,
    applyRef,
    compareRef,
    headingRef,
    questionRef,
    wrap,
    toggleWrap,
    panelRef,
    promptOpen,
    togglePrompt,
    promptRef,
    promptCut,
  } = useProposalPanel(client, projectId);
  const { proposal, action, error, overwrite } = proposals;
  const headingId = useId();

  let body;
  if (proposal === null) {
    body = (
      <div className="flex flex-col gap-1.5 px-4 py-4">
        {lastNoteItem === undefined ? null : <ProposalNoteLine note={lastNoteItem} />}
        <p className="text-sm font-medium text-ink">
          {proposals.loaded ? 'Nothing waiting for review' : 'Checking for a proposal…'}
        </p>
        <p className="wrap-anywhere text-sm text-ink-2">
          {proposals.loadError === null
            ? 'When the agent changes files, the change waits here as a diff. Apply keeps it, Discard puts the files back.'
            : `The proposals could not be read: ${proposals.loadError}`}
        </p>
      </div>
    );
  } else {
    const additions = files.reduce((sum, file) => sum + file.additions, 0);
    const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
    body = (
      <div className="flex flex-col gap-3 px-4 py-3">
        <div className="flex flex-col items-start gap-1">
          <p
            ref={promptRef}
            id={`${headingId}-prompt`}
            className={cx('wrap-anywhere text-sm text-ink-2', !promptOpen && 'line-clamp-2')}
          >
            <span className="text-ink-3">From </span>
            <q className="text-ink">{proposal.prompt}</q>
          </p>
          {promptCut ? (
            <button
              type="button"
              aria-expanded={promptOpen}
              aria-controls={`${headingId}-prompt`}
              onClick={togglePrompt}
              className="press focus-ring min-h-8 rounded-ctl text-sm font-medium text-ink-2 underline decoration-ink-3 underline-offset-2 hover:text-ink"
            >
              {promptOpen ? 'Show less' : 'Show the whole request'}
            </button>
          ) : null}
        </div>
        {proposal.status === 'failed' ? (
          <Notice tone="fail">
            This change could not be captured, so there is no diff to apply. Discard puts the files
            back to how they were before the request.
          </Notice>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="mono text-mono text-ink-2">
                {plural(proposal.files.length, 'file')}
                {additions + deletions > 0 ? ', ' : null}
                <Counts additions={additions} deletions={deletions} />
              </p>
              <button
                type="button"
                aria-pressed={wrap}
                onClick={toggleWrap}
                className={cx(
                  'toggle-button press focus-ring flex min-h-8 items-center gap-1.5 rounded-ctl border border-ctl px-2 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink',
                  PRESSED,
                )}
              >
                <WrapText aria-hidden="true" className="size-4" />
                Wrap long lines
              </button>
            </div>
            <div
              data-diff-scroll
              className="max-h-[min(34rem,60dvh)] overflow-y-auto rounded-node [scrollbar-gutter:stable] [scrollbar-width:thin]"
            >
              <DiffView files={files} label="Changed files" wrap={wrap} />
            </div>
          </>
        )}
        {proposal.patchTruncated ? (
          <Notice tone="info">
            The diff is longer than Frisket shows, so the last files list only their names. Apply
            still commits every file listed.
          </Notice>
        ) : null}
        {proposal.changesIgnoreRules ? (
          <Notice tone="warn">
            This change edits the ignore rules (.gitignore), so git may start or stop tracking other
            files. Look at that file before you apply.
          </Notice>
        ) : null}
        {proposal.recovered ? (
          <Notice tone="info">
            Frisket stopped during this request, so the change was picked up when the project opened
            again. It may hold edits made in between.
          </Notice>
        ) : null}
        {view === 'switching' ? (
          <Notice tone="warn">
            A Compare was cut short, so some files may show the proposal and some the state before
            the turn. Compare or Discard finishes the switch.
          </Notice>
        ) : null}
        {error === null ? null : <Notice tone="fail">{error}</Notice>}
        {overwrite === null ? null : (
          <div
            ref={questionRef}
            tabIndex={-1}
            role="group"
            aria-labelledby={`${headingId}-overwrite`}
            className="focus-ring flex flex-col gap-3 rounded-node border border-warn bg-warn-soft p-3"
          >
            <p id={`${headingId}-overwrite`} className="flex items-start gap-2 text-sm text-ink">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />
              <span className="wrap-anywhere min-w-0">
                <span className="font-medium">You edited files after this change.</span> Discarding
                now writes the files from before the request over those edits, and they are lost.
                Apply waits until you choose.{' '}
                <span className="mt-1 block text-ink-2">
                  Edited since:{' '}
                  <span className="mono wrap-anywhere text-mono">
                    {editedFiles(overwrite.message)}
                  </span>
                </span>
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={proposals.keepEdits}>
                Keep the edits
              </Button>
              <Button
                size="sm"
                variant="ghost"
                busy={action === 'discard'}
                onClick={() => {
                  proposals.discard(true);
                }}
                className="border border-fail text-fail hover:bg-fail-soft"
              >
                Discard and lose the edits
              </Button>
            </div>
          </div>
        )}
        <div className="sticky bottom-0 -mb-3 grid grid-cols-2 gap-2 rounded-b-panel border-t border-line bg-surface pt-3 pb-3 @min-[480px]:flex @min-[480px]:flex-wrap @min-[480px]:items-center">
          <Button
            ref={applyRef}
            variant="primary"
            icon={<Check />}
            busy={action === 'apply'}
            disabled={!canApply}
            aria-keyshortcuts={shortcut.aria}
            onClick={proposals.apply}
            className="col-span-2"
          >
            Apply
            <kbd className="ml-1 rounded-ctl border border-current px-1 font-sans text-sm leading-4 opacity-80">
              <span aria-hidden="true">{shortcut.keys}</span>
              <span className="sr-only">, shortcut {shortcut.spoken}</span>
            </kbd>
          </Button>
          <Button
            ref={compareRef}
            icon={<Eye />}
            busy={action === 'compare'}
            disabled={!pending || overwrite !== null || (action !== null && action !== 'compare')}
            aria-pressed={view === 'pre-turn'}
            aria-describedby={`${headingId}-compare`}
            onClick={() => {
              proposals.compare(view === 'pre-turn' ? 'proposed' : 'pre-turn');
            }}
            className={cx('toggle-button', PRESSED)}
          >
            Compare
          </Button>
          <Button
            variant="ghost"
            icon={<Undo2 />}
            busy={action === 'discard' && overwrite === null}
            disabled={overwrite !== null || (action !== null && action !== 'discard')}
            onClick={() => {
              proposals.discard();
            }}
            ref={discardRef}
            className="@min-[480px]:ml-auto"
          >
            Discard
          </Button>
          <p
            id={`${headingId}-compare`}
            className="col-span-2 text-sm text-ink-3 @min-[480px]:order-last @min-[480px]:basis-full"
          >
            Compare switches the files and the proofs to how they were before the request.
          </p>
        </div>
      </div>
    );
  }

  return (
    <section
      ref={panelRef}
      aria-labelledby={headingId}
      data-proposal={proposal === null ? 'none' : proposal.status}
      className={cx(
        '@container rounded-panel border bg-surface text-ink shadow-panel',
        'border-line',
        className,
      )}
    >
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2">
        <h2
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="text-md font-semibold text-ink outline-none"
        >
          Proposal
        </h2>
        {proposal === null ? null : (
          <span className="rounded-pill border border-dashed border-ink-3 px-2 text-sm leading-5 text-ink-2">
            {proposal.status === 'failed' ? 'Not captured' : 'Waiting for review'}
          </span>
        )}
        {view === 'pre-turn' && proposal !== null ? (
          <span className="flex items-center gap-1 rounded-pill border border-ink px-2 text-sm leading-5 font-medium text-ink">
            <Eye aria-hidden="true" className="size-3.5" />
            Showing before the change
          </span>
        ) : null}
      </header>
      {body}
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {lastNote}
      </p>
    </section>
  );
}
