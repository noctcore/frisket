import { useSyncExternalStore } from 'react';

import type { SidecarClient } from './sidecar-client.ts';
import type { SessionsState } from './session-state.ts';
import { type SessionStore, sessionStoreFor } from './session-store.ts';

/**
 * The agent sessions and the actions on them. Every component using it sees the same sessions,
 * and each pushed event re-renders them. The actions reject with the sidecar's error.
 */
export function useSessions(client: SidecarClient): {
  state: SessionsState;
  store: SessionStore;
} {
  const store = sessionStoreFor(client);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return { state, store };
}
