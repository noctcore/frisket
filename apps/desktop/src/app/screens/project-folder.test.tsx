// @vitest-environment happy-dom
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import { SidecarRequestError, type SidecarTransport } from '../../lib/transport.ts';
import { useProjectFolder } from './ProjectStageScreen.hooks.ts';

const NOW = '2026-12-04T00:00:00.000Z';

function clientOpening(answer: (projectId: string) => unknown) {
  const opened: unknown[] = [];
  const transport: SidecarTransport = {
    name: 'test',
    request: (method, params) => {
      if (method !== 'projects.open') return Promise.reject(new Error(`unexpected ${method}`));
      opened.push(params);
      try {
        return Promise.resolve(answer((params as { projectId: string }).projectId));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
  return { client: new SidecarClient(transport), opened };
}

const project = (id: string) => ({
  project: {
    status: 'available',
    id,
    name: id,
    rootPath: `/Users/ada/Frisket/${id}`,
    stage: 'design',
    createdAt: NOW,
    updatedAt: NOW,
    lastOpenedAt: NOW,
  },
  manifest: {
    version: 1,
    id,
    name: id,
    createdAt: NOW,
    updatedAt: NOW,
    stage: 'design',
    providerId: 'claude',
    sessionId: null,
    templateId: 'vite-react',
    devices: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
  },
});

describe('useProjectFolder', () => {
  it('opens the project and gives its root, starting again for another project', async () => {
    const { client, opened } = clientOpening(project);
    const { result, rerender } = renderHook(({ id }) => useProjectFolder(client, id), {
      initialProps: { id: 'ledgerly' },
    });
    expect(result.current).toEqual({ status: 'opening' });
    await waitFor(() => {
      expect(result.current).toEqual({
        status: 'open',
        rootPath: '/Users/ada/Frisket/ledgerly',
        devices: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      });
    });
    rerender({ id: 'atlas' });
    expect(result.current).toEqual({ status: 'opening' });
    await waitFor(() => {
      expect(result.current).toEqual({
        status: 'open',
        rootPath: '/Users/ada/Frisket/atlas',
        devices: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      });
    });
    expect(opened).toEqual([{ projectId: 'ledgerly' }, { projectId: 'atlas' }]);
  });

  it('reports why the project could not be opened', async () => {
    const { client } = clientOpening(() => {
      throw new SidecarRequestError('folder-missing', 'The project folder is gone.');
    });
    const { result } = renderHook(() => useProjectFolder(client, 'ledgerly'));
    await waitFor(() => {
      expect(result.current).toEqual({ status: 'failed', message: 'The project folder is gone.' });
    });
  });
});
