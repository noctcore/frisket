import type { ModelDescriptor } from '@frisket/contracts';
import { useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useSettings } from '../../lib/use-settings.ts';

/** The one provider the studio talks to in v0.1. */
export const AGENT_PROVIDER = 'claude';

export type ModelList =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly models: readonly ModelDescriptor[] }
  | { readonly status: 'failed' };

/** The provider's models, asked once per owner (never when `enabled` is false). */
export function useModelList(client: SidecarClient, enabled = true): ModelList {
  const [list, setList] = useState<ModelList>({ status: 'loading' });
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    client
      .request('providers.models', { providerId: AGENT_PROVIDER })
      .then(({ models }) => {
        if (live) setList({ status: 'ready', models });
      })
      .catch(() => {
        // The chip then offers only the provider's default; starting still works.
        if (live) setList({ status: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [client, enabled]);
  return list;
}

/**
 * Whether the provider takes a model change in a running chat, from its capabilities. True until
 * the answer says otherwise (a failed lookup must not lock the picker for no reason).
 */
export function useCanSwitchModel(client: SidecarClient, enabled = true): boolean {
  const [can, setCan] = useState(true);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    client
      .request('providers.list', {})
      .then(({ providers }) => {
        const provider = providers.find((entry) => entry.providerId === AGENT_PROVIDER);
        if (live && provider !== undefined) setCan(provider.capabilities.switchModel);
      })
      .catch(() => {
        // Keep the picker usable; a provider that refuses says so when the change is made.
      });
    return () => {
      live = false;
    };
  }, [client, enabled]);
  return can;
}

/** The model a new conversation starts with: the settings default, else the provider's own. */
export function defaultModelId(
  settingsDefault: string | null,
  models: readonly ModelDescriptor[],
): string | null {
  // With a list, a settings default the provider no longer offers is skipped, so it never starts
  // a session; with no list to check against (it failed) the settings default stands.
  const offered =
    settingsDefault !== null &&
    (models.length === 0 || models.some((entry) => entry.id === settingsDefault));
  return offered ? settingsDefault : (models.find((entry) => entry.isDefault)?.id ?? null);
}

export interface HomeModelChoice {
  readonly models: readonly ModelDescriptor[];
  /** The model to start the project with; null while it is not known or the list failed. */
  readonly model: string | null;
  readonly loading: boolean;
  readonly setModel: (model: string) => void;
}

/**
 * The model for a project that is about to start, from Home. The settings default is preselected
 * once both the list and the settings are known, so the chip never shows a model it then swaps.
 * When the list fails the chip offers the default only and the start carries no model.
 */
export function useHomeModel(client: SidecarClient): HomeModelChoice {
  const list = useModelList(client);
  const { state } = useSettings(client);
  const [picked, setPicked] = useState<string | null>(null);
  const models = list.status === 'ready' ? list.models : [];
  const loading =
    list.status === 'loading' || state.status === 'idle' || state.status === 'loading';
  const settingsDefault = state.status === 'ready' ? state.settings.defaultModel : null;
  const fallback = loading ? null : defaultModelId(settingsDefault, models);
  const known = (id: string | null) => id !== null && models.some((entry) => entry.id === id);
  const model = known(picked) ? picked : known(fallback) ? fallback : null;
  return { models, model, loading, setModel: setPicked };
}
