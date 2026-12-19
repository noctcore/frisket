import type { ProofDevice } from '@frisket/core';
import { useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { type ProjectRoute, writeLastRoute } from '../last-route.ts';

/** Remembers where this project was left, so opening it again lands on the same stage and panel. */
export function useRememberRoute(projectId: string, route: ProjectRoute): void {
  const { stage, panel } = route;
  useEffect(() => {
    writeLastRoute(projectId, { stage, panel });
  }, [projectId, stage, panel]);
}

export type ProjectFolder =
  | { readonly status: 'opening' }
  | {
      readonly status: 'open';
      readonly rootPath: string;
      /** The viewports the project's proofs render at, from its manifest. */
      readonly devices: readonly ProofDevice[];
    }
  | { readonly status: 'failed'; readonly message: string };

/** Opens the project through the sidecar, for the folder the agent works in. */
export function useProjectFolder(client: SidecarClient, projectId: string): ProjectFolder {
  const [folder, setFolder] = useState<{ id: string; folder: ProjectFolder } | null>(null);
  useEffect(() => {
    let live = true;
    client
      .request('projects.open', { projectId })
      .then(({ project, manifest }) => {
        if (live) {
          setFolder({
            id: projectId,
            folder: { status: 'open', rootPath: project.rootPath, devices: manifest.devices },
          });
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        if (live) setFolder({ id: projectId, folder: { status: 'failed', message } });
      });
    return () => {
      live = false;
    };
  }, [client, projectId]);
  // A folder answered for another project is stale until this one answers.
  return folder?.id === projectId ? folder.folder : { status: 'opening' };
}
