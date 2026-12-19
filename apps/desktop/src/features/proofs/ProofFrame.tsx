import type { ProofRect } from '@frisket/contracts';
import type { ProofDevice } from '@frisket/core';
import { ArrowLeft, ArrowRight, EyeOff, Monitor, Smartphone, Tablet } from 'lucide-react';
import type { ReactNode } from 'react';

import { CommentPin, type FramePin } from '../comments/CommentPin.tsx';

import { cx } from '../../components/cx.ts';
import { IconButton } from '../../components/index.ts';
import { SelectionRing } from '../selection/SelectionRing.tsx';
import { useElementWidth } from './element-width.hooks.ts';
import { useReportScale } from './ProofFrame.hooks.ts';
import { PROOF_SANDBOX } from './proof-origin.ts';
import { PROOF_ZOOMS, type ProofZoom, zoomLabel } from './proof-layout.ts';

const DEVICE_ICONS: Record<string, ReactNode> = {
  desktop: <Monitor />,
  tablet: <Tablet />,
  mobile: <Smartphone />,
};

export function deviceIcon(device: ProofDevice): ReactNode {
  return DEVICE_ICONS[device.id] ?? <Monitor />;
}

export interface ProofFrameProps {
  readonly device: ProofDevice;
  /** The checked loopback address of the dev server. */
  readonly src: string;
  readonly zoom: ProofZoom;
  readonly onZoom: (zoom: ProofZoom) => void;
  /** Null when the frame is already first or last. */
  readonly onMoveEarlier: (() => void) | null;
  readonly onMoveLater: (() => void) | null;
  readonly onHide: () => void;
  /** Where this proof shows the selected element, or null when it shows none. */
  readonly selected: ProofRect | null;
  /** Hands the frame element to the selection, which talks to its page. */
  readonly frameRef: (frame: HTMLIFrameElement | null) => void;
  readonly onLoad: () => void;
  /** The frame's paint scale changed. */
  readonly onScale: (scale: number) => void;
  /** The comment pins this proof shows, and a comment's composer or card under the page. */
  readonly comments?: FrameComments | undefined;
}

/** What one proof draws for comments. */
export interface FrameComments {
  readonly pins: readonly FramePin[];
  readonly onPin: (commentId: string) => void;
  /** A comment's composer or card, in the frame's column right under the page. */
  readonly below: ReactNode;
}

/**
 * One live proof: the page at the device's CSS width and height, scaled with a transform to its
 * cell of the canvas grid (Fit) or to a fixed zoom. The frame keeps its real size, so the page's
 * own media queries see the device width; only the paint is scaled.
 */
export function ProofFrame({
  device,
  src,
  zoom,
  onZoom,
  onMoveEarlier,
  onMoveLater,
  onHide,
  selected,
  frameRef,
  onLoad,
  onScale,
  comments,
}: ProofFrameProps) {
  const [cell, width] = useElementWidth<HTMLDivElement>();
  const scale = zoom === 'fit' ? (width === null ? null : width / device.width) : zoom;
  const zoomId = `zoom-${device.id}`;
  const pins =
    scale === null || comments === undefined
      ? null
      : comments.pins.map((pin) => (
          <CommentPin
            key={pin.id}
            pin={pin}
            scale={scale}
            frameWidth={device.width * scale}
            frameHeight={device.height * scale}
            onOpen={comments.onPin}
          />
        ));
  useReportScale(scale, onScale);
  const options = [
    { value: 'fit', label: 'Fit' },
    ...PROOF_ZOOMS.map((level) => ({ value: String(level), label: zoomLabel(level) })),
  ].map((option) => (
    <option key={option.value} value={option.value}>
      {option.label}
    </option>
  ));
  return (
    // Three subgrid rows (label, controls, page), so every frame's label and controls line up
    // with the others whatever the page heights. The controls come before the page, so the tab
    // order reaches them before the page's own links.
    <figure
      aria-label={`${device.label} proof`}
      className="row-span-3 grid min-w-0 grid-rows-subgrid gap-y-1.5"
      data-device={device.id}
    >
      <figcaption className="flex min-h-6 min-w-0 items-center gap-1.5 text-sm [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-3">
        <span aria-hidden="true">{deviceIcon(device)}</span>
        <span className="font-medium text-ink">{device.label}</span>
        <span className="mono text-ink-2">{device.width}</span>
        {scale === null ? null : (
          <span className="mono ml-auto text-ink-2">
            <span className="sr-only">shown at </span>
            {zoomLabel(scale)}
          </span>
        )}
      </figcaption>
      <div role="group" aria-label={`${device.label} frame`} className="flex items-center gap-0.5">
        <label htmlFor={zoomId} className="sr-only">
          {device.label} zoom
        </label>
        <select
          id={zoomId}
          value={String(zoom)}
          onChange={(event) => {
            const value = event.target.value;
            onZoom(value === 'fit' ? 'fit' : Number(value));
          }}
          className="focus-ring mono mr-1 h-8 rounded-ctl border border-line-2 bg-surface px-1.5 text-ink hover:border-ink-3"
        >
          {options}
        </select>
        <IconButton
          size="sm"
          label={`Move ${device.label} earlier`}
          icon={<ArrowLeft />}
          disabled={onMoveEarlier === null}
          onClick={onMoveEarlier ?? undefined}
        />
        <IconButton
          size="sm"
          label={`Move ${device.label} later`}
          icon={<ArrowRight />}
          disabled={onMoveLater === null}
          onClick={onMoveLater ?? undefined}
        />
        <IconButton size="sm" label={`Hide ${device.label}`} icon={<EyeOff />} onClick={onHide} />
      </div>
      <div ref={cell} className="min-w-0">
        <div
          className="relative overflow-hidden rounded-node border border-line bg-surface shadow-panel"
          style={
            scale === null
              ? { aspectRatio: `${String(device.width)} / ${String(device.height)}` }
              : { width: device.width * scale, height: device.height * scale }
          }
        >
          {/* Loads at once; shown when the cell is measured, so it never flashes at full size. */}
          <iframe
            ref={frameRef}
            onLoad={onLoad}
            src={src}
            title={`${device.label} proof, ${String(device.width)} px wide`}
            sandbox={PROOF_SANDBOX}
            referrerPolicy="no-referrer"
            width={device.width}
            height={device.height}
            className={cx(
              'block origin-top-left border-0 bg-surface',
              scale === null && 'invisible',
            )}
            style={scale === null ? undefined : { transform: `scale(${String(scale)})` }}
          />
          {scale === null || selected === null ? null : (
            <SelectionRing
              rect={selected}
              scale={scale}
              frameWidth={device.width * scale}
              frameHeight={device.height * scale}
            />
          )}
          {pins}
        </div>
        {comments?.below ?? null}
      </div>
    </figure>
  );
}
