import { checkProjectName } from '@frisket/core';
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

describe('nameFromPrompt and the core name rule', () => {
  const accepted = (prompt: string) => {
    const name = nameFromPrompt(prompt);
    expect('name' in checkProjectName(name)).toBe(true);
    return name;
  };
  it('drops a zero width joiner from an emoji sequence', () => {
    expect(accepted('\u{1F469}\u200D\u{1F4BB} portfolio for me')).toBe(
      '\u{1F469}\u{1F4BB} portfolio for me',
    );
  });
  it('drops direction marks from right to left text', () => {
    expect(accepted('\u200Fموقع\u200E لمتجر صغير')).toBe('موقع لمتجر صغير');
  });
  it('reads a zero width space as a word break and drops the byte order mark', () => {
    expect(accepted('\uFEFFa\u200Bb docs site')).toBe('A b docs site');
  });
  it('keeps the words of text that breaks them with a zero width space', () => {
    expect(accepted('ภาษาไทย\u200Bเว็บไซต์')).toBe('ภาษาไทย เว็บไซต์');
  });
  it('never cuts a surrogate pair at the length limit', () => {
    const name = accepted('x'.repeat(59) + '\u{1F600}\u{1F600}');
    expect(Array.from(name)).toHaveLength(60);
    expect(name.endsWith('\u{1F600}')).toBe(true);
  });
  it('falls back when nothing usable is left', () => {
    expect(accepted('\u200B\u200D')).toBe('New project');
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
