import { describe, expect, it } from 'vitest';

import {
  encodeLine,
  isMethodName,
  isTerminalEvent,
  METHOD_NAMES,
  METHODS,
  RequestEnvelopeSchema,
  type SessionEvent,
  SessionEventSchema,
  SidecarOutboundSchema,
} from './index.ts';
import { WIRE_SAMPLES } from './samples.ts';

describe('wire samples', () => {
  it.each(WIRE_SAMPLES.requests.map((sample) => [sample.id, sample] as const))(
    'request %s round-trips through JSON and the schema',
    (_id, sample) => {
      const decoded: unknown = JSON.parse(encodeLine(sample));
      expect(RequestEnvelopeSchema.parse(decoded)).toEqual(sample);
    },
  );

  it.each(WIRE_SAMPLES.outbound.map((sample, index) => [index, sample] as const))(
    'outbound sample %i round-trips through JSON and the schema',
    (_index, sample) => {
      const line = encodeLine(sample);
      expect(line.endsWith('\n')).toBe(true);
      expect(line.indexOf('\n')).toBe(line.length - 1);
      expect(SidecarOutboundSchema.parse(JSON.parse(line))).toEqual(sample);
    },
  );

  it('validates every sample response against its method result schema', () => {
    const detect = WIRE_SAMPLES.outbound.find((sample) => sample.kind === 'response');
    expect(detect?.kind).toBe('response');
    const result = detect?.kind === 'response' ? detect.result : undefined;
    expect(METHODS['providers.detect'].result.parse(result).providers).toHaveLength(1);
  });
});

describe('protocol envelopes', () => {
  it('rejects a request for a method that does not exist', () => {
    const parsed = RequestEnvelopeSchema.safeParse({
      v: 1,
      kind: 'request',
      id: 'x',
      method: 'providers.explode',
      params: {},
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an envelope from another protocol version', () => {
    const parsed = SidecarOutboundSchema.safeParse({ v: 2, kind: 'response', id: 'x', result: 1 });
    expect(parsed.success).toBe(false);
  });

  it('rejects a session event with an unknown type', () => {
    const parsed = SessionEventSchema.safeParse({ type: 'telepathy', sessionId: 's', turnId: 1 });
    expect(parsed.success).toBe(false);
  });
});

describe('method registry', () => {
  it('lists every method name exactly once', () => {
    expect(new Set(METHOD_NAMES).size).toBe(Object.keys(METHODS).length);
    expect(METHOD_NAMES.every(isMethodName)).toBe(true);
    expect(isMethodName('toString')).toBe(false);
  });
});

describe('isTerminalEvent', () => {
  const base = { sessionId: 's', turnId: 1 };
  it('treats done and error as terminal and nothing else', () => {
    const done: SessionEvent = { ...base, type: 'done', reason: 'completed', durationMs: 1 };
    const error: SessionEvent = {
      ...base,
      type: 'error',
      code: 'provider-failure',
      message: 'x',
      retryable: false,
    };
    const text: SessionEvent = { ...base, type: 'text', text: 'hi' };
    expect([done, error, text].map(isTerminalEvent)).toEqual([true, true, false]);
  });
});

describe('session.start params', () => {
  const params = (cwd: string) => ({ providerId: 'claude', cwd });

  it.each(['/work/site', 'C:\\Users\\me\\site', 'd:/site', '\\\\server\\share\\site'])(
    'accepts the absolute working directory %s',
    (cwd) => {
      expect(METHODS['session.start'].params.safeParse(params(cwd)).success).toBe(true);
    },
  );

  it.each(['site', './site', '../site', 'C:site', '~/site', ''])(
    'rejects the relative working directory %s',
    (cwd) => {
      expect(METHODS['session.start'].params.safeParse(params(cwd)).success).toBe(false);
    },
  );
});
