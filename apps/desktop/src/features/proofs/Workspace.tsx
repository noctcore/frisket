import type { ProofDevice } from '@frisket/core';
import { Code, Eye, MessageSquarePlus, MousePointerClick, RotateCw } from 'lucide-react';
import { useId } from 'react';

import { Button, Chip, IconButton, SegmentedControl, Tooltip } from '../../components/index.ts';
import { cx } from '../../components/cx.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { CommentsSection } from '../comments/CommentsSection.tsx';
import { commentCanvas } from '../comments/CommentCanvas.tsx';
import { useCommentPins, useComments } from '../comments/Comments.hooks.ts';
import { CommandField } from '../inspector/CommandField.tsx';
import { useSelectionCommand } from '../inspector/CommandField.hooks.ts';
import { Inspector } from '../inspector/Inspector.tsx';
import { SelectionSection } from '../inspector/SelectionSection.tsx';
import { ProposalPanel } from '../proposals/ProposalPanel.tsx';
import { usePinRects, useProofSelection, useSelection } from '../selection/selection.hooks.ts';
import { OverlayNotice } from '../selection/OverlayNotice.tsx';
import { useOverlayNotice } from '../selection/OverlayNotice.hooks.ts';
import { SELECT_SHORTCUT } from '../selection/select-mode.ts';
import { selectionStore } from '../selection/selection-store.ts';
import { CodeView, type CodeTarget, DEFAULT_CODE_TARGET } from './CodeView.tsx';
import { deviceIcon } from './ProofFrame.tsx';
import { ProofsCanvas } from './ProofsCanvas.tsx';
import { useSelecting, useWorkspace } from './Workspace.hooks.ts';

const VIEWS = [
  { value: 'preview', label: 'Preview', icon: <Eye /> },
  { value: 'code', label: 'Code', icon: <Code /> },
] as const;

/** What the address line says about the server. */
function serverLabel(src: string | null, state: string | undefined): string {
  if (src !== null) return src.replace(/^http:\/\//, '').replace(/\/$/, '');
  if (state === 'failed') return 'Not running';
  return 'Starting…';
}

export interface WorkspaceProps {
  readonly client: SidecarClient;
  readonly projectId: string;
  /** The project's proof devices, or null while the project opens. */
  readonly devices: readonly ProofDevice[] | null;
  /** The project folder the agent works in, or null until it is open. */
  readonly cwd?: string | null;
}

/**
 * The Design stage's workspace: the toolbar with the Preview and Code switch, the live proofs of
 * the project's dev server (which runs while the workspace is open) and the inspector beside
 * them. Clicking an element in any proof selects it in all of them; the inspector shows its
 * source and sizes and takes a command about it for the agent, and the Code view opens on the
 * selection's file and line. Below the selection, the inspector holds the proposal waiting for
 * review. Beside the proofs the column is 18rem, and 400 px from 1700 px windows, where the
 * proofs still fit, so the diff reads better.
 */
export function Workspace({ client, projectId, devices, cwd = null }: WorkspaceProps) {
  const { server, src, placed, view, setView, reloadKey, reload, toggle, move, zoom } =
    useWorkspace(client, projectId, devices);
  const devicesLabel = useId();
  const selectionState = useSelection();
  const shown = placed?.filter((item) => !item.hidden).map((item) => item.device) ?? [];
  const shownIds = placed === null ? null : shown.map((device) => device.id);
  const pins = useCommentPins(client, projectId);
  const {
    selecting,
    held,
    toggle: toggleSelect,
    setCommentOn,
  } = useSelecting(projectId, view === 'preview');
  const { capture, ...proofSelection } = useProofSelection(
    src,
    projectId,
    shownIds,
    selectionStore,
    pins,
    undefined,
    selecting,
  );
  const overlayNotice = useOverlayNotice(client, projectId, cwd, reload);
  const { selection } = selectionState;
  const command = useSelectionCommand(client, cwd, projectId, selection, capture);
  const pinRects = usePinRects();
  const comments = useComments(client, projectId, cwd, pinRects, capture, undefined, setCommentOn);
  const canvasComments = commentCanvas(comments, pinRects, shownIds ?? []);
  const codeTarget: CodeTarget =
    selection === null
      ? DEFAULT_CODE_TARGET
      : { path: selection.path, line: selection.source.line };

  const toggles =
    placed?.map(({ device, hidden }) => (
      <li key={device.id}>
        <Chip
          icon={deviceIcon(device)}
          selected={!hidden}
          onToggle={() => {
            toggle(device.id);
          }}
        >
          {device.label}
        </Chip>
      </li>
    )) ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h1 tabIndex={-1} className="sr-only">
        Design
      </h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-panel border border-line bg-surface px-3 py-2 shadow-panel">
        <SegmentedControl label="View" size="sm" options={VIEWS} value={view} onChange={setView} />
        {view === 'preview' ? (
          <Tooltip
            content={
              held
                ? 'Comment keeps Select on while it runs'
                : `Pick elements in the proofs (${SELECT_SHORTCUT.label}, when focus is outside a proof)`
            }
          >
            {(trigger) => (
              <Button
                size="sm"
                variant="ghost"
                icon={<MousePointerClick />}
                aria-pressed={selecting}
                aria-keyshortcuts={SELECT_SHORTCUT.label}
                // Comment holds Select on while it runs, so the button cannot turn it off then.
                aria-disabled={held || undefined}
                onClick={toggleSelect}
                className={cx(
                  selecting &&
                    'border-ink bg-surface-2 text-ink ring-1 ring-ink forced-colors:border-[Highlight]',
                )}
                {...trigger}
              >
                Select
                <span className="inline-block min-w-[3ch] text-left text-ink-2">
                  {selecting ? 'On' : 'Off'}
                </span>
              </Button>
            )}
          </Tooltip>
        ) : null}
        {view === 'preview' ? (
          <Button
            size="sm"
            variant="ghost"
            icon={<MessageSquarePlus />}
            aria-pressed={comments.composer.mode}
            onClick={() => {
              comments.composer.setMode(!comments.composer.mode);
            }}
            className={cx(
              comments.composer.mode &&
                'border-ink bg-surface-2 text-ink ring-1 ring-ink forced-colors:border-[Highlight]',
            )}
          >
            Comment
          </Button>
        ) : null}
        <span role="status" className="text-sm text-ink-2 empty:hidden">
          {view === 'preview' && comments.composer.mode
            ? 'Click an element to pin a comment. Escape stops.'
            : ''}
        </span>
        <span className="mono text-ink-2">
          <span className="sr-only">Dev server: </span>
          {serverLabel(src, server.status?.state)}
        </span>
        {view === 'preview' && toggles !== null ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span id={devicesLabel} className="text-sm text-ink-2">
              Devices
            </span>
            <ul aria-labelledby={devicesLabel} className="flex flex-wrap items-center gap-1.5">
              {toggles}
            </ul>
          </div>
        ) : null}
        {view === 'preview' ? (
          <IconButton
            size="sm"
            label="Reload the proofs"
            icon={<RotateCw />}
            disabled={src === null}
            className={toggles === null ? 'ml-auto' : undefined}
            onClick={reload}
          />
        ) : null}
      </div>
      <div className="grid min-w-0 items-start gap-3 2xl:max-[1700px]:grid-cols-[minmax(0,1fr)_18rem] min-[1700px]:grid-cols-[minmax(0,1fr)_400px]">
        {view === 'code' ? (
          <CodeView client={client} projectId={projectId} target={codeTarget} />
        ) : (
          <ProofsCanvas
            status={server.status}
            log={server.log}
            requestError={server.requestError}
            devices={placed}
            reloadKey={reloadKey}
            onRestart={server.restart}
            onToggle={toggle}
            onMove={move}
            onZoom={zoom}
            selection={{ ...proofSelection, rects: selectionState.rects }}
            comments={canvasComments}
          />
        )}
        <Inspector>
          <SelectionSection
            state={selectionState}
            selecting={selecting}
            notice={<OverlayNotice notice={overlayNotice} />}
            devices={shown}
            onShowCode={() => {
              setView('code');
            }}
            onClear={() => {
              selectionStore.clear();
            }}
          >
            <CommandField command={command} />
          </SelectionSection>
          <ProposalPanel client={client} projectId={projectId} />
          <CommentsSection view={comments} />
        </Inspector>
      </div>
    </div>
  );
}
