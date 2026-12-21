import type { ProofDevice } from '@frisket/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { isTypingTarget } from '../../lib/typing-target.ts';
import { type DevServerView, useDevServer } from './DevServer.hooks.ts';
import {
  moveDevice,
  type PlacedDevice,
  placeDevices,
  type ProofLayout,
  type ProofZoom,
  readLayout,
  setZoom,
  toggleHidden,
  writeLayout,
} from './proof-layout.ts';
import { SELECT_SHORTCUT, useSelectMode } from '../selection/select-mode.ts';
import { proofOrigin } from './proof-origin.ts';

/** The project's saved proof layout, written back on every change. */
export function useProofLayout(
  projectId: string,
): [ProofLayout, (change: (layout: ProofLayout) => ProofLayout) => void] {
  const [state, setState] = useState(() => ({ projectId, layout: readLayout(projectId) }));
  const layout = state.projectId === projectId ? state.layout : readLayout(projectId);
  const update = useCallback(
    (change: (current: ProofLayout) => ProofLayout) => {
      setState((previous) => {
        const base = previous.projectId === projectId ? previous.layout : readLayout(projectId);
        const next = change(base);
        writeLayout(projectId, next);
        return { projectId, layout: next };
      });
    },
    [projectId],
  );
  return [layout, update];
}

export type WorkspaceView = 'preview' | 'code';

export interface WorkspaceState {
  readonly server: DevServerView;
  /** The checked loopback address of the dev server, or null while it is not running. */
  readonly src: string | null;
  /** The devices in their saved order with their state, or null while the project opens. */
  readonly placed: readonly PlacedDevice[] | null;
  readonly view: WorkspaceView;
  readonly setView: (view: WorkspaceView) => void;
  readonly reloadKey: number;
  readonly reload: () => void;
  readonly toggle: (id: string) => void;
  readonly move: (id: string, step: -1 | 1) => void;
  readonly zoom: (id: string, zoom: ProofZoom) => void;
}

/** The workspace's server, layout and view. */
export function useWorkspace(
  client: SidecarClient,
  projectId: string,
  devices: readonly ProofDevice[] | null,
): WorkspaceState {
  const server = useDevServer(client, projectId);
  const [layout, updateLayout] = useProofLayout(projectId);
  const [view, setView] = useState<WorkspaceView>('preview');
  const [reloadKey, setReloadKey] = useState(0);
  const placed = useMemo(
    () => (devices === null ? null : placeDevices(devices, layout)),
    [devices, layout],
  );
  return {
    server,
    src: server.status === null ? null : proofOrigin(server.status),
    placed,
    view,
    setView,
    reloadKey,
    reload: () => {
      setReloadKey((key) => key + 1);
    },
    toggle: (id) => {
      updateLayout((current) => toggleHidden(current, id));
    },
    move: (id, step) => {
      if (placed !== null) updateLayout((current) => moveDevice(placed, current, id, step));
    },
    zoom: (id, zoom) => {
      updateLayout((current) => setZoom(current, id, zoom));
    },
  };
}

/** Alt+S flips Select. It reads the key's position (`code`), so it works on every layout. */
function useSelectShortcut(active: boolean, toggle: () => void): void {
  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== SELECT_SHORTCUT.code || !event.altKey || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      // Where the person is typing (or composing, or holding AltGr for a character) the key is
      // theirs: Option+S types a letter on a Mac and AltGr+S one on Windows.
      if (event.isComposing || isTypingTarget(event.target)) return;
      if (event.getModifierState('AltGraph')) return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [active, toggle]);
}

/**
 * Whether the proofs are selecting: the person's Select choice (per project, off by default) or
 * Comment, which needs a click to pick an element and so holds Select on while it runs. Comment
 * never changes the person's own choice, so when it ends Select is as they left it.
 */
export function useSelecting(projectId: string, preview: boolean) {
  const [selectOn, setSelectOn] = useSelectMode(projectId);
  const [commentOn, setCommentOn] = useState(false);
  const toggle = useCallback(() => {
    if (!commentOn) setSelectOn(!selectOn);
  }, [commentOn, selectOn, setSelectOn]);
  useSelectShortcut(preview, toggle);
  return { selecting: selectOn || commentOn, held: commentOn, toggle, setCommentOn };
}
