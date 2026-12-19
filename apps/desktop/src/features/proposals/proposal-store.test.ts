import type { MethodName, Proposal } from '@frisket/contracts';
import { describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import { SidecarRequestError, type SidecarSignal } from '../../lib/transport.ts';
import { ProposalStore } from './proposal-store.ts';

const proposal = (id: string, view: Proposal['view'] = 'proposed'): Proposal => ({
  id,
  projectId: 'ledgerly',
  status: 'pending',
  prompt: 'Tighten the hero copy',
  createdAt: '2026-12-19T10:00:00.000Z',
  view,
  files: [{ path: 'app/src/Hero.tsx', change: 'modified' }],
  patch: '',
  patchTruncated: false,
  changesIgnoreRules: false,
  recovered: false,
});

/** A store over a sidecar whose answers the test changes as it goes. */
function setup(answers: Partial<Record<MethodName, (params: unknown) => unknown>>) {
  const calls: [MethodName, unknown][] = [];
  const listeners = new Set<(signal: SidecarSignal) => void>();
  const client = new SidecarClient({
    name: 'test',
    request: (method, params) => {
      calls.push([method, params]);
      const answer = answers[method];
      if (answer === undefined) return Promise.reject(new Error(`unexpected ${method}`));
      try {
        return Promise.resolve(answer(params));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const emit = (event: unknown) => {
    for (const listener of listeners) listener({ channel: 'event', payload: event });
  };
  const store = new ProposalStore(client);
  const sent = (method: MethodName) => calls.filter(([name]) => name === method);
  return { store, sent, emit };
}

describe('ProposalStore', () => {
  it('ties the overwrite question to its proposal and drops it when another one waits', async () => {
    let waiting = proposal('proposal-0001');
    const { store, sent } = setup({
      'proposals.list': () => ({ proposals: [waiting] }),
      'proposals.discard': () => {
        throw new SidecarRequestError('project-error', 'Files changed', 'proposal-conflict');
      },
    });
    await store.load('ledgerly');
    await store.discard('ledgerly');
    expect(store.project('ledgerly').overwrite).toEqual({
      proposalId: 'proposal-0001',
      message: 'Files changed',
    });

    waiting = proposal('proposal-0002');
    await store.load('ledgerly');
    expect(store.project('ledgerly').overwrite).toBeNull();
    // The answer to the first proposal's question never writes over edits for the second.
    await store.discard('ledgerly', true);
    expect(sent('proposals.discard')).toHaveLength(1);
  });

  it('lists again after a failed Compare, so a switch cut short shows', async () => {
    let listed = proposal('proposal-0001');
    const { store, sent } = setup({
      'proposals.list': () => ({ proposals: [listed] }),
      'proposals.compare': () => {
        listed = proposal('proposal-0001', 'switching');
        throw new SidecarRequestError('project-error', 'git checkout failed');
      },
    });
    await store.load('ledgerly');
    await store.compare('ledgerly', 'pre-turn');
    await vi.waitFor(() => {
      expect(store.project('ledgerly').proposal?.view).toBe('switching');
    });
    expect(store.project('ledgerly').error).toBe('git checkout failed');
    expect(sent('proposals.list')).toHaveLength(2);
  });

  it('treats an Apply that finds the proposal already settled as settled, not failed', async () => {
    let waiting: Proposal | null = proposal('proposal-0001');
    const { store, sent, emit } = setup({
      'proposals.list': () => ({ proposals: waiting === null ? [] : [waiting] }),
      'proposals.apply': () => {
        // Apply directly committed it a moment earlier and said so.
        waiting = null;
        emit({
          type: 'proposals.changed',
          projectId: 'ledgerly',
          prompt: 'Tighten the hero copy',
          appliedCommit: 'abcdef1234567890abcdef1234567890abcdef12',
        });
        throw new SidecarRequestError('project-error', 'No proposal', 'unknown-proposal');
      },
    });
    await store.load('ledgerly');
    await store.apply('ledgerly');
    const state = store.project('ledgerly');
    expect(state.proposal).toBeNull();
    expect(state.error).toBeNull();
    expect(state.notes.map((note) => note.text)).toEqual(['Applied directly as commit abcdef1.']);
    expect(sent('proposals.list').length).toBeGreaterThanOrEqual(2);
  });

  it('says plainly when an Apply finds the proposal gone with nothing to explain it', async () => {
    let waiting: Proposal | null = proposal('proposal-0001');
    const { store } = setup({
      'proposals.list': () => ({ proposals: waiting === null ? [] : [waiting] }),
      'proposals.apply': () => {
        waiting = null;
        throw new SidecarRequestError('project-error', 'No proposal', 'unknown-proposal');
      },
    });
    await store.load('ledgerly');
    await store.apply('ledgerly');
    const state = store.project('ledgerly');
    expect(state.error).toBeNull();
    expect(state.notes.map((note) => [note.text, note.tone])).toEqual([
      ['This proposal was no longer waiting; nothing was applied.', 'done'],
    ]);
  });
});
