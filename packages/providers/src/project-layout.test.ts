import { describe, expect, it } from 'vitest';

import { PROJECT_LAYOUT_INSTRUCTIONS, withProjectLayout } from './project-layout.ts';

describe('withProjectLayout', () => {
  it('is the layout block alone when the caller adds nothing', () => {
    expect(withProjectLayout()).toBe(PROJECT_LAYOUT_INSTRUCTIONS);
    expect(withProjectLayout('  \n ')).toBe(PROJECT_LAYOUT_INSTRUCTIONS);
  });

  it('puts the caller text after the layout block', () => {
    expect(withProjectLayout(' Keep it calm. ')).toBe(
      `${PROJECT_LAYOUT_INSTRUCTIONS}\n\nKeep it calm.`,
    );
  });
});

describe('PROJECT_LAYOUT_INSTRUCTIONS', () => {
  it('names every part of the project folder and the token file', () => {
    for (const part of ['project.json', 'app/', '.frisket/', 'app/src/styles/tokens.css', 'pnpm']) {
      expect(PROJECT_LAYOUT_INSTRUCTIONS).toContain(part);
    }
  });

  it('stays short enough to send on every turn', () => {
    expect(PROJECT_LAYOUT_INSTRUCTIONS.length).toBeLessThan(1500);
  });
});
