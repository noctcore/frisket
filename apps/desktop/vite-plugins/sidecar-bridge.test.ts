import { describe, expect, it } from 'vitest';

import { allowedOrigins, isAllowedOrigin, replyId } from './sidecar-bridge.ts';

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
