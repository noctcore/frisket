// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ToolBlock } from '../../lib/session-state.ts';
import { StepsGroup } from './StepsGroup.tsx';

const failedSkill = (content: string): ToolBlock => ({
  kind: 'tool',
  toolUseId: 'u1',
  toolName: 'Skill',
  input: { skill: 'taste' },
  result: { isError: true, content },
});

const view = (step: ToolBlock) =>
  render(
    <StepsGroup steps={[step]} cwd={null} live={false} open onToggle={vi.fn()} listId="steps-1" />,
  );

describe('StepsGroup', () => {
  it('shows why a step failed as wrapped plain text', () => {
    view(failedSkill('Unknown skill: <b>taste</b> https://example.com/' + 'a'.repeat(300)));
    const reason = screen.getByText(/Unknown skill/);
    expect([
      reason.getAttribute('role'),
      reason.tabIndex,
      reason.getAttribute('aria-label'),
      reason.classList.contains('wrap-anywhere'),
      reason.querySelector('b'),
    ]).toEqual(['region', 0, 'Why Skill failed', true, null]);
    expect(screen.getByText('failed')).toBeTruthy();
  });

  it('shows no reason for a step that did not fail', () => {
    view({ ...failedSkill('x'), result: { isError: false, content: 'fine' } });
    expect(screen.queryByText('fine')).toBeNull();
  });
});
