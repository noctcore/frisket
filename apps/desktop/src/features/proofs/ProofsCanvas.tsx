import type { DevServerStatus } from '@frisket/contracts';
import type { ReactNode } from 'react';

import type { FramePin } from '../comments/CommentPin.tsx';

import type { CanvasSelection } from '../selection/selection.hooks.ts';

import { fitMinWidth, fitWeight, type PlacedDevice, type ProofZoom } from './proof-layout.ts';
import { proofOrigin } from './proof-origin.ts';
import { ProofFrame } from './ProofFrame.tsx';
import { useMoveFocus } from './ProofsCanvas.hooks.ts';
import { ProofsFailed, ProofsStarting } from './ProofsStates.tsx';

export interface ProofsCanvasProps {
  readonly status: DevServerStatus | null;
  readonly log: readonly string[];
  readonly requestError: string | null;
  readonly devices: readonly PlacedDevice[] | null;
  /** Bumped to reload every frame (the frames' own pages, never the shell). */
  readonly reloadKey: number;
  readonly onRestart: () => void;
  readonly onToggle: (id: string) => void;
  readonly onMove: (id: string, step: -1 | 1) => void;
  readonly onZoom: (id: string, zoom: ProofZoom) => void;
  /** Where each proof shows the selected element, and the frames' link to the selection. */
  readonly selection: CanvasSelection;
  /** The comments on each proof: their pins, and a composer or card under the proof. */
  readonly comments?: CanvasComments;
}

/** What the canvas draws for comments, by device id. */
export interface CanvasComments {
  readonly pinsFor: (device: string) => readonly FramePin[];
  readonly belowFor: (device: string) => ReactNode;
  readonly onPin: (commentId: string) => void;
}

/** The grid column a frame takes: a share of the width in Fit, else its scaled device width. */
function column({ device, zoom }: PlacedDevice): string {
  return zoom === 'fit'
    ? `minmax(${String(fitMinWidth(device))}px, ${String(fitWeight(device))}fr)`
    : `${String(Math.round(device.width * zoom))}px`;
}

/**
 * The proofs: every shown device as a live frame of the same dev server, side by side on a grid.
 * While the server installs or starts there is one starting state, and when it fails or stops
 * one failure state with its log, never a row of blank frames. The frames stay in DOM order, the
 * order they are shown in, so the reading and tab order match the screen; a move therefore
 * reloads the moved frames' pages (a moved iframe always reloads), and focus stays on the moved
 * frame's move control.
 */
export function ProofsCanvas({
  status,
  log,
  requestError,
  devices,
  reloadKey,
  onRestart,
  onToggle,
  onMove,
  onZoom,
  selection,
  comments,
}: ProofsCanvasProps) {
  const { canvas, moved } = useMoveFocus();
  if (requestError !== null && status?.state !== 'running') {
    return (
      <ProofsFailed
        title="The preview could not start"
        message={requestError}
        lines={log}
        onRestart={onRestart}
      />
    );
  }
  if (status?.state === 'failed') {
    return (
      <ProofsFailed
        title={
          status.failure?.code === 'install-failed'
            ? 'The dependencies did not install'
            : 'The preview stopped'
        }
        message={status.failure?.message ?? 'The dev server stopped.'}
        lines={
          status.failure !== null && status.failure.lastLines.length > 0
            ? status.failure.lastLines
            : log
        }
        onRestart={onRestart}
      />
    );
  }
  const src = status === null ? null : proofOrigin(status);
  if (status?.state === 'running' && src === null) {
    return (
      <ProofsFailed
        title="The preview was blocked"
        message="The dev server reported an address that is not this computer's loopback, so nothing was loaded."
        lines={[]}
        onRestart={onRestart}
      />
    );
  }
  if (src === null || devices === null) {
    return <ProofsStarting status={status} lastLine={log.at(-1) ?? null} />;
  }

  const shown = devices.filter((placed) => !placed.hidden);
  if (shown.length === 0) {
    return (
      <div className="grid min-h-64 place-items-center rounded-panel border border-line bg-surface p-6 text-center shadow-panel">
        <p className="max-w-sm text-sm text-ink-2">
          Every proof is hidden. Show a device from the toolbar to see the page again.
        </p>
      </div>
    );
  }
  const frames = shown.map((placed, index) => {
    const { id, label } = placed.device;
    const move = (step: -1 | 1): void => {
      moved(label, step);
      onMove(id, step);
    };
    return (
      <ProofFrame
        key={`${id}:${String(reloadKey)}`}
        device={placed.device}
        src={src}
        zoom={placed.zoom}
        onZoom={(zoom) => {
          onZoom(id, zoom);
        }}
        onMoveEarlier={
          index === 0
            ? null
            : () => {
                move(-1);
              }
        }
        onMoveLater={
          index === shown.length - 1
            ? null
            : () => {
                move(1);
              }
        }
        onHide={() => {
          onToggle(id);
        }}
        selected={selection.rects.get(id) ?? null}
        frameRef={selection.frameRef(id)}
        onLoad={() => {
          selection.frameLoaded(id);
        }}
        onScale={(scale) => {
          selection.frameScaled(id, scale);
        }}
        comments={
          comments === undefined
            ? undefined
            : { pins: comments.pinsFor(id), onPin: comments.onPin, below: comments.belowFor(id) }
        }
      />
    );
  });
  return (
    <div ref={canvas} className="overflow-x-auto pb-2">
      <div
        className="grid items-start gap-x-5"
        style={{
          gridTemplateColumns: shown.map(column).join(' '),
          gridTemplateRows: 'auto auto auto',
        }}
      >
        {frames}
      </div>
    </div>
  );
}
