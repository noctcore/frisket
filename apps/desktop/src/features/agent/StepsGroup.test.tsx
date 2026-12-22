// @vitest-environment happy-dom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('opens a step to show its input and what it gave back, as plain text', async () => {
    const user = userEvent.setup();
    const step: ToolBlock = {
      kind: 'tool',
      toolUseId: 'u2',
      toolName: 'Bash',
      input: { command: 'pnpm build', description: 'Build' },
      result: { isError: false, content: 'done <b>ok</b>\u202E' },
    };
    view(step);
    const row = screen.getByRole('button', { name: /Bash pnpm build/ });
    const details = document.getElementById(row.getAttribute('aria-controls') ?? '');
    expect([row.getAttribute('aria-expanded'), details?.hidden]).toEqual(['false', true]);
    await user.click(row);
    const input = screen.getByRole('region', { name: 'Bash input' });
    const result = screen.getByRole('region', { name: 'Bash result' });
    expect([
      row.getAttribute('aria-expanded'),
      details?.hidden,
      input.textContent,
      result.textContent,
      result.tabIndex,
      within(result).queryByText('ok', { selector: 'b' }),
    ]).toEqual(['true', false, 'pnpm build', 'done <b>ok</b>', 0, null]);
  });

  it('names other tools by their target, and counts failures in the header', () => {
    render(
      <StepsGroup
        steps={[
          failedSkill('nope'),
          {
            kind: 'tool',
            toolUseId: 'u3',
            toolName: 'Read',
            input: { file_path: 'a.txt' },
            result: null,
          },
        ]}
        cwd={null}
        live={false}
        open
        onToggle={vi.fn()}
        listId="steps-2"
      />,
    );
    expect(screen.getByRole('button', { name: 'Steps 1 failed 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Read a\.txt/ })).toBeTruthy();
  });
});
