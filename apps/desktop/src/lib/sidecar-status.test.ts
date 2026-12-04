import { describe, expect, it } from 'vitest';

import { parseSidecarStatus } from './sidecar-status.ts';

describe('parseSidecarStatus', () => {
  it.each([
    [{ state: 'starting' }],
    [{ state: 'ready', protocolVersion: 1, sidecarVersion: '0.1.0' }],
    [{ state: 'restarting', attempt: 2 }],
    [{ state: 'stopped' }],
    [{ state: 'failed', message: 'gave up after 5 attempts' }],
  ])('reads %o', (payload) => {
    expect(parseSidecarStatus(payload)).toEqual(payload);
  });

  it.each([
    [null],
    ['ready'],
    [{ state: 'exploded' }],
    [{ state: 'ready', protocolVersion: '1', sidecarVersion: '0.1.0' }],
    [{ state: 'restarting' }],
    [{ state: 'failed' }],
  ])('refuses %o', (payload) => {
    expect(parseSidecarStatus(payload)).toBeNull();
  });

  it('keeps only the fields the UI knows', () => {
    expect(parseSidecarStatus({ state: 'stopped', extra: true })).toEqual({ state: 'stopped' });
  });
});
