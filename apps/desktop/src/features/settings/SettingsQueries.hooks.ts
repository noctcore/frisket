import type { ModelDescriptor, ProviderSummary } from '@frisket/contracts';
import { useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { messageOf } from './message.ts';

export type ModelsState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly models: readonly ModelDescriptor[] }
  | { readonly status: 'failed'; readonly message: string };

/** The models a provider offers, from `providers.models`. */
export function useModels(client: SidecarClient, providerId: string): ModelsState {
  const [state, setState] = useState<ModelsState>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    client
      .request('providers.models', { providerId })
      .then(({ models }) => {
        if (live) setState({ status: 'ready', models });
      })
      .catch((error: unknown) => {
        if (live) setState({ status: 'failed', message: messageOf(error) });
      });
    return () => {
      live = false;
    };
  }, [client, providerId]);
  return state;
}

export type ProvidersState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly providers: readonly ProviderSummary[] }
  | { readonly status: 'failed'; readonly message: string };

/** The providers this build ships, from `providers.list`. */
export function useProviders(client: SidecarClient): ProvidersState {
  const [state, setState] = useState<ProvidersState>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    client
      .request('providers.list', {})
      .then(({ providers }) => {
        if (live) setState({ status: 'ready', providers });
      })
      .catch((error: unknown) => {
        if (live) setState({ status: 'failed', message: messageOf(error) });
      });
    return () => {
      live = false;
    };
  }, [client]);
  return state;
}
