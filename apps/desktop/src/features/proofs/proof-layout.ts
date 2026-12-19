import type { ProofDevice } from '@frisket/core';

/** A frame's zoom: fit its share of the canvas, or a fixed fraction of the device width. */
export type ProofZoom = 'fit' | number;

/** The fixed zooms offered besides Fit. */
export const PROOF_ZOOMS = [0.25, 0.33, 0.5, 0.75, 1] as const;

/**
 * How the proofs of one project are laid out: frame order, hidden frames and each frame's zoom,
 * by device id. View state for this machine, like the last route.
 */
export interface ProofLayout {
  readonly order: readonly string[];
  readonly hidden: readonly string[];
  readonly zoom: Readonly<Record<string, ProofZoom>>;
}

export const EMPTY_LAYOUT: ProofLayout = { order: [], hidden: [], zoom: {} };

/** A device with its place in the layout. */
export interface PlacedDevice {
  readonly device: ProofDevice;
  readonly hidden: boolean;
  readonly zoom: ProofZoom;
}

const isZoom = (value: unknown): value is ProofZoom =>
  value === 'fit' || PROOF_ZOOMS.some((zoom) => zoom === value);

/** The devices in the saved order (unknown ids dropped, new devices after the known ones). */
export function placeDevices(
  devices: readonly ProofDevice[],
  layout: ProofLayout,
): readonly PlacedDevice[] {
  const rank = (id: string): number => {
    const index = layout.order.indexOf(id);
    return index === -1 ? layout.order.length : index;
  };
  return devices
    .map((device, index) => ({ device, index }))
    .sort((a, b) => rank(a.device.id) - rank(b.device.id) || a.index - b.index)
    .map(({ device }) => ({
      device,
      hidden: layout.hidden.includes(device.id),
      zoom: layout.zoom[device.id] ?? 'fit',
    }));
}

/** Hide a shown frame or show a hidden one. */
export function toggleHidden(layout: ProofLayout, id: string): ProofLayout {
  const hidden = layout.hidden.includes(id)
    ? layout.hidden.filter((other) => other !== id)
    : [...layout.hidden, id];
  return { ...layout, hidden };
}

/**
 * Move a frame past the next shown frame before (-1) or after (1) it, in the current order of
 * `devices`; hidden frames keep their places.
 */
export function moveDevice(
  devices: readonly PlacedDevice[],
  layout: ProofLayout,
  id: string,
  step: -1 | 1,
): ProofLayout {
  const order = devices.map((placed) => placed.device.id);
  const from = order.indexOf(id);
  let to = from + step;
  while (to >= 0 && to < devices.length && devices[to]?.hidden === true) to += step;
  if (from === -1 || to < 0 || to >= order.length) return layout;
  const moved = [...order];
  [moved[from], moved[to]] = [order[to] ?? id, id];
  return { ...layout, order: moved };
}

export function setZoom(layout: ProofLayout, id: string, zoom: ProofZoom): ProofLayout {
  return { ...layout, zoom: { ...layout.zoom, [id]: zoom } };
}

const PREFIX = 'frisket:proofs:';

/** The storage it uses, narrowed so tests can pass a map and private windows fail softly. */
export type LayoutStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): LayoutStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').slice(0, 32)
    : [];

/**
 * The saved layout of a project's proofs, or the empty one when there is none or it no longer
 * parses. Kept in localStorage, like the last route, and not in the project folder: it is this
 * machine's view, it changes on every zoom click, and it should never show up in the person's
 * git status or a proposal.
 */
export function readLayout(
  projectId: string,
  storage: LayoutStorage | null = defaultStorage(),
): ProofLayout {
  let raw: string | null;
  try {
    raw = storage?.getItem(PREFIX + projectId) ?? null;
  } catch {
    return EMPTY_LAYOUT;
  }
  if (raw === null) return EMPTY_LAYOUT;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return EMPTY_LAYOUT;
  }
  if (typeof value !== 'object' || value === null) return EMPTY_LAYOUT;
  const record = value as Record<string, unknown>;
  const zoom: Record<string, ProofZoom> = {};
  if (typeof record.zoom === 'object' && record.zoom !== null) {
    for (const [id, level] of Object.entries(record.zoom).slice(0, 32)) {
      if (isZoom(level)) zoom[id] = level;
    }
  }
  return { order: stringList(record.order), hidden: stringList(record.hidden), zoom };
}

export function writeLayout(
  projectId: string,
  layout: ProofLayout,
  storage: LayoutStorage | null = defaultStorage(),
): void {
  try {
    storage?.setItem(PREFIX + projectId, JSON.stringify(layout));
  } catch {
    // Storage full or blocked: the layout is a convenience, so dropping it is fine.
  }
}

/** "48%" for a scale of 0.48. */
export function zoomLabel(scale: number): string {
  return `${String(Math.round(scale * 100))}%`;
}

/**
 * How much of the canvas width a frame in Fit asks for, as a grid `fr` weight. Proportional to
 * the device width would leave the phone too small to read beside a 1440 px desktop, so the
 * weight grows slower than the width: the desktop stays the largest frame and the phone stays
 * legible.
 */
export function fitWeight(device: ProofDevice): number {
  return Math.round(device.width ** 0.85);
}

/**
 * The narrowest a frame in Fit gets, in CSS pixels: a quarter of the device, and never under
 * 180 px so a phone stays readable. Below that the canvas scrolls sideways instead.
 */
export function fitMinWidth(device: ProofDevice): number {
  return Math.max(Math.round(device.width / 4), Math.min(device.width, 180));
}
