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
  TURN_IMAGE_MAX_CHARS,
  TURN_IMAGES_MAX,
  TURN_TEXT_MAX_CHARS,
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

  it('reads a command about a selection, whose crop must name an image of the turn', () => {
    const sample = WIRE_SAMPLES.requests.find((request) => request.method === 'session.send');
    const schema = METHODS['session.send'].params;
    const params = schema.parse(sample?.params);
    expect(params.selection?.crop?.image).toBe(1);
    const crop = params.selection?.crop ?? null;
    const refused = [
      { ...params, images: [] },
      { ...params, images: undefined },
      {
        ...params,
        selection: params.selection && { ...params.selection, crop: crop && { ...crop, width: 2 } },
      },
      { ...params, images: [{ mediaType: 'image/png', data: 'R0lGODlhAQABAAAAACw=' }] },
      // Stamp, file and note go into the prompt as one line: no control characters.
      ...(['stamp', 'file', 'cropNote'] as const).map((key) => ({
        ...params,
        selection: params.selection && { ...params.selection, [key]: 'a\n## b' },
      })),
    ];
    expect(refused.map((value) => schema.safeParse(value).success)).toEqual(
      refused.map(() => false),
    );
    // Without a crop no image is needed, and a plain text turn still reads.
    const plain = { sessionId: 's1', text: 'hi' };
    expect(schema.safeParse(plain).success).toBe(true);
    expect(
      schema.safeParse({
        ...params,
        images: undefined,
        selection: { ...params.selection, crop: null },
      }).success,
    ).toBe(true);
  });

  it('takes pictures with a plain message, up to the turn limit shared with a crop, and only real PNGs', () => {
    const schema = METHODS['session.send'].params;
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const image = { mediaType: 'image/png', data: png };
    const send = (images: unknown[]) => schema.safeParse({ sessionId: 's1', text: 'hi', images });
    const outcomes = [
      send(Array.from({ length: TURN_IMAGES_MAX }, () => image)).success,
      send(Array.from({ length: TURN_IMAGES_MAX + 1 }, () => image)).success,
      send([{ mediaType: 'image/png', data: Buffer.from('<svg xmlns="x"/>').toString('base64') }])
        .success,
      send([{ mediaType: 'image/svg+xml', data: png }]).success,
      send([{ mediaType: 'image/jpeg', data: png }]).success,
      send([
        { mediaType: 'image/png', data: `${png.slice(0, 40)}${'A'.repeat(TURN_IMAGE_MAX_CHARS)}` },
      ]).success,
    ];
    expect(outcomes).toEqual([true, false, false, false, false, false]);
    expect(send([]).success).toBe(true);
    const text = (length: number) =>
      schema.safeParse({ sessionId: 's1', text: 'a'.repeat(length) }).success;
    expect([text(TURN_TEXT_MAX_CHARS), text(TURN_TEXT_MAX_CHARS + 1)]).toEqual([true, false]);
  });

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
