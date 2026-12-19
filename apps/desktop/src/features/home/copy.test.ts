import { describe, expect, it } from 'vitest';

import { firstMessage, nameFromPrompt, updatedAgo } from './copy.ts';

describe('nameFromPrompt', () => {
  it('uses the first words, capitalised, without path characters', () => {
    expect(nameFromPrompt('a landing page for a small bakery, warm and simple')).toBe(
      'A landing page for a small',
    );
    expect(nameFromPrompt('docs/api: v2')).toBe('Docs api v2');
  });
  it('falls back for a prompt of only symbols and caps the length', () => {
    expect(nameFromPrompt('???')).toBe('New project');
    expect(nameFromPrompt('x'.repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe('firstMessage', () => {
  it('leads with the chosen kind and leaves Other and none alone', () => {
    expect(firstMessage(' a bakery ', 'landing')).toBe('I want to make a landing page. a bakery');
    expect(firstMessage('a bakery', 'other')).toBe('a bakery');
    expect(firstMessage('a bakery', null)).toBe('a bakery');
  });
});

describe('updatedAgo', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  it('reads relative time', () => {
    expect(updatedAgo('2026-12-19T09:00:00Z', now)).toBe('3 hours ago');
    expect(updatedAgo('2026-12-18T12:00:00Z', now)).toBe('yesterday');
    expect(updatedAgo('2026-12-19T11:59:40Z', now)).toBe('just now');
    expect(updatedAgo('nope', now)).toBe('unknown');
  });
});
