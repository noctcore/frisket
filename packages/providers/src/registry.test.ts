import type { ProviderDetection } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { ProviderError } from './errors.ts';
import { ProviderRegistry } from './registry.ts';
import { FakeProvider } from './testing/fake-provider.ts';

class HangingProvider extends FakeProvider {
  override detect(): Promise<ProviderDetection> {
    return new Promise(() => undefined);
  }
}

class BrokenProvider extends FakeProvider {
  override detect(): Promise<ProviderDetection> {
    return Promise.reject(new Error('cli crashed'));
  }
}

function errorOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return null;
}

describe('ProviderRegistry', () => {
  it('registers, lists and looks up providers by id', () => {
    const registry = new ProviderRegistry().register(new FakeProvider({ id: 'one' }));
    registry.register(new FakeProvider({ id: 'two' }));
    expect(registry.list().map((provider) => provider.id)).toEqual(['one', 'two']);
    expect(registry.get('two').id).toBe('two');
    expect(registry.summaries()[0]?.capabilities.streaming).toBe(true);
  });

  it('refuses a duplicate id', () => {
    const registry = new ProviderRegistry().register(new FakeProvider({ id: 'one' }));
    expect(errorOf(() => registry.register(new FakeProvider({ id: 'one' })))).toBeInstanceOf(
      ProviderError,
    );
  });

  it('throws a typed unknown-provider error for a missing id', () => {
    expect(errorOf(() => new ProviderRegistry().get('codex'))).toMatchObject({
      code: 'unknown-provider',
    });
  });

  it('isolates a provider whose detection fails or hangs', async () => {
    const registry = new ProviderRegistry()
      .register(new FakeProvider({ id: 'good' }))
      .register(new BrokenProvider({ id: 'broken' }))
      .register(new HangingProvider({ id: 'hanging' }));
    const detections = await registry.detectAll({ timeoutMs: 30 });
    expect(detections.map((detection) => [detection.providerId, detection.installed])).toEqual([
      ['good', true],
      ['broken', false],
      ['hanging', false],
    ]);
    expect(detections[1]?.problems).toEqual(['cli crashed']);
    expect(detections[2]?.problems[0]).toMatch(/longer than 30 ms/);
  });
});
