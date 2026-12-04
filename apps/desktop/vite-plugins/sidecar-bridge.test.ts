import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { ErrorEnvelopeSchema, SHELL_ONLY_METHODS } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import {
  allowedOrigins,
  BRIDGE_REFUSED_METHODS,
  EventStreams,
  eventOf,
  isAllowedEventsRequest,
  isAllowedOrigin,
  replyId,
  shellOnlyReply,
  sidecarBridge,
} from './sidecar-bridge.ts';

describe('shellOnlyReply', () => {
  it('refuses exactly the shell-only methods of the contract', () => {
    expect(BRIDGE_REFUSED_METHODS).toEqual(SHELL_ONLY_METHODS);
  });

  it('answers grants.issue with a shell-only error envelope and relays the rest', () => {
    const reply = shellOnlyReply('dev-1', 'grants.issue');
    expect(ErrorEnvelopeSchema.parse(JSON.parse(reply ?? 'null'))).toMatchObject({
      id: 'dev-1',
      error: { code: 'shell-only' },
    });
    expect(shellOnlyReply('dev-2', 'projects.create')).toBeNull();
  });
});

describe('replyId', () => {
  it('reads the id of a response or error line', () => {
    expect(replyId('{"v":1,"kind":"response","id":"dev-1","result":{}}')).toBe('dev-1');
  });

  it('ignores lines that are not JSON or carry no string id', () => {
    expect(replyId('Bun v1.4.2 warning: something')).toBeNull();
    expect(replyId('{"v":1,"kind":"event","event":{"type":"sidecar.ready"}}')).toBeNull();
    expect(replyId('{"v":1,"kind":"error","id":null}')).toBeNull();
    expect(replyId('[1,2]')).toBeNull();
    expect(replyId('')).toBeNull();
  });
});

describe('isAllowedOrigin', () => {
  const allowed = allowedOrigins(5173);

  it('accepts the dev server itself on 127.0.0.1 and localhost', () => {
    expect(isAllowedOrigin('http://127.0.0.1:5173', allowed)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', allowed)).toBe(true);
  });

  it('rejects other sites, other ports and requests without an Origin', () => {
    expect(isAllowedOrigin('https://evil.example', allowed)).toBe(false);
    expect(isAllowedOrigin('http://127.0.0.1:3000', allowed)).toBe(false);
    expect(isAllowedOrigin('null', allowed)).toBe(false);
    expect(isAllowedOrigin(undefined, allowed)).toBe(false);
  });
});

describe('isAllowedEventsRequest', () => {
  const PAGE = { host: '127.0.0.1:5173', 'sec-fetch-site': 'same-origin' };

  it('accepts the dev page, which sends no Origin on a same-origin GET', () => {
    expect(isAllowedEventsRequest(PAGE, 5173)).toBe(true);
    expect(
      isAllowedEventsRequest({ host: 'localhost:5173', origin: 'http://localhost:5173' }, 5173),
    ).toBe(true);
  });

  it('refuses a foreign Origin, a cross-site fetch and a request with neither header', () => {
    expect(isAllowedEventsRequest({ ...PAGE, origin: 'https://evil.example' }, 5173)).toBe(false);
    expect(isAllowedEventsRequest({ ...PAGE, 'sec-fetch-site': 'cross-site' }, 5173)).toBe(false);
    expect(isAllowedEventsRequest({ host: '127.0.0.1:5173' }, 5173)).toBe(false);
  });

  it('refuses a rebound DNS name even when the browser calls it same-origin', () => {
    expect(isAllowedEventsRequest({ ...PAGE, host: 'evil.example:5173' }, 5173)).toBe(false);
    expect(isAllowedEventsRequest({ ...PAGE, host: undefined }, 5173)).toBe(false);
  });
});

describe('eventOf', () => {
  it('reads the event of an event line and ignores everything else', () => {
    expect(eventOf('{"v":1,"kind":"event","event":{"type":"sidecar.ready"}}')).toEqual({
      type: 'sidecar.ready',
    });
    expect(eventOf('{"v":1,"kind":"response","id":"dev-1","result":{}}')).toBeNull();
    expect(eventOf('{"v":1,"kind":"event","event":null}')).toBeNull();
    expect(eventOf('Bun warning')).toBeNull();
  });
});

/** Just enough of a request and response for the event stream. */
function connection(method: string, headers: IncomingMessage['headers']) {
  const req = Object.assign(new EventEmitter(), { method, headers }) as unknown as IncomingMessage;
  const written: string[] = [];
  const state = { status: 0, ended: false, headers: {} as Record<string, string> };
  const res = {
    set statusCode(value: number) {
      state.status = value;
    },
    setHeader: (name: string, value: string) => {
      state.headers[name] = value;
    },
    write: (chunk: string) => {
      written.push(chunk);
      return true;
    },
    end: () => {
      state.ended = true;
    },
  } as unknown as ServerResponse;
  return { req, res, written, state };
}

describe('EventStreams', () => {
  const PAGE = { host: '127.0.0.1:5173', 'sec-fetch-site': 'same-origin' };

  it('streams named events to the dev page until it disconnects', () => {
    const streams = new EventStreams();
    const page = connection('GET', PAGE);
    streams.open(page.req, page.res, 5173);
    expect(page.state.status).toBe(200);
    expect(page.state.headers['content-type']).toBe('text/event-stream');
    streams.send('sidecar-status', { state: 'stopped' });
    expect(page.written.at(-1)).toBe('event: sidecar-status\ndata: {"state":"stopped"}\n\n');
    expect(streams.size).toBe(1);

    page.req.emit('close');
    expect(streams.size).toBe(0);
    const before = page.written.length;
    streams.send('sidecar-event', { type: 'sidecar.ready' });
    expect(page.written).toHaveLength(before);
  });

  it('refuses another site with 403 and keeps nothing open', () => {
    const streams = new EventStreams();
    const evil = connection('GET', { ...PAGE, origin: 'https://evil.example' });
    streams.open(evil.req, evil.res, 5173);
    expect(evil.state).toMatchObject({ status: 403, ended: true });
    expect(evil.written).toEqual([]);
    expect(streams.size).toBe(0);
  });

  it('answers only GET', () => {
    const streams = new EventStreams();
    const post = connection('POST', PAGE);
    streams.open(post.req, post.res, 5173);
    expect(post.state).toMatchObject({ status: 405, ended: true });
    expect(streams.size).toBe(0);
  });

  it('ends every stream when the dev server closes', () => {
    const streams = new EventStreams();
    const page = connection('GET', PAGE);
    streams.open(page.req, page.res, 5173);
    streams.closeAll();
    expect(page.state.ended).toBe(true);
    expect(streams.size).toBe(0);
  });
});

describe('sidecarBridge', () => {
  it('exists only in the dev server, never in a build or the preview server', () => {
    const plugin = sidecarBridge();
    expect(plugin.apply).toBe('serve');
    expect(plugin.configureServer).toBeTypeOf('function');
    expect(plugin).not.toHaveProperty('configurePreviewServer');
  });
});
