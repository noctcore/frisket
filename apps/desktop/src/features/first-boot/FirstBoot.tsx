import { PRODUCT } from '@frisket/core';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useProviderDetection } from './FirstBoot.hooks.ts';
import { ProviderRow } from './ProviderRow.tsx';

export interface FirstBootProps {
  readonly client: SidecarClient;
}

/** The first screen: can this machine run an agent? One row per registered provider. */
export function FirstBoot({ client }: FirstBootProps) {
  const { state, retry } = useProviderDetection(client);
  const rows =
    state.status === 'ready'
      ? state.providers.map((detection) => (
          <ProviderRow key={detection.providerId} detection={detection} />
        ))
      : null;
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-8">
      <header>
        <p className="font-mono text-xs uppercase tracking-wider text-ink-3">{PRODUCT.name}</p>
        <h1 className="mt-1 text-lg font-semibold text-ink">Agent setup</h1>
        <p className="mt-1 text-sm text-ink-2">
          {PRODUCT.name} runs agents through the CLI you already use. Nothing here asks for a key.
        </p>
      </header>
      <section aria-live="polite" aria-busy={state.status === 'loading'}>
        {state.status === 'loading' ? (
          <p className="text-sm text-ink-2">Checking this machine…</p>
        ) : null}
        {state.status === 'failed' ? (
          <p role="alert" className="rounded-ctl bg-fail-soft p-3 text-sm text-ink">
            Could not reach the sidecar: {state.message}
          </p>
        ) : null}
        {rows === null ? null : <ul className="space-y-3">{rows}</ul>}
      </section>
      <div>
        <button
          type="button"
          onClick={retry}
          className="rounded-ctl bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-transform duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Check again
        </button>
      </div>
      <p className="font-mono text-xs text-ink-3">via {client.transport.name}</p>
    </main>
  );
}
