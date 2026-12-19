import type { ProofDevice } from '@frisket/core';
import { Code, Eye, RotateCw } from 'lucide-react';
import { useId } from 'react';

import { Chip, IconButton, SegmentedControl } from '../../components/index.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { CodeView, DEFAULT_CODE_TARGET } from './CodeView.tsx';
import { deviceIcon } from './ProofFrame.tsx';
import { ProofsCanvas } from './ProofsCanvas.tsx';
import { useWorkspace } from './Workspace.hooks.ts';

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
}

/**
 * The Design stage's workspace: the toolbar with the Preview and Code switch, and the live proofs
 * of the project's dev server, which runs while the workspace is open. Selection, measurements
 * and the inspector attach to the proofs later; the Code view already takes a file and a line.
 */
export function Workspace({ client, projectId, devices }: WorkspaceProps) {
  const { server, src, placed, view, setView, reloadKey, reload, toggle, move, zoom } =
    useWorkspace(client, projectId, devices);
  const devicesLabel = useId();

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
      {view === 'code' ? (
        <CodeView client={client} projectId={projectId} target={DEFAULT_CODE_TARGET} />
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
        />
      )}
    </div>
  );
}
