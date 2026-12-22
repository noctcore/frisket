// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Turn } from '../../lib/session-state.ts';
import { TurnView } from './TurnView.tsx';

// A layout engine is absent here, so these check the classes that keep long text inside the panel.
const URLS = [1, 2, 3, 4]
  .map(
    (n) =>
      `https://cdn.discordapp.com/attachments/1234567890/98765432109876543${String(n)}/Screenshot_with_a_very_long_name.png?ex=6761a2b3&is=67605133&hm=0123456789abcdef0123456789abcdef`,
  )
  .join(' ');

const TURN: Turn = {
  turnId: 1,
  prompt: `Use these ${URLS}`,
  request: null,
  attachments: [],
  model: null,
  status: 'failed',
  blocks: [{ kind: 'text', text: `Looking at ${URLS}` }],
  fileEdits: [],
  usage: null,
  error: { code: 'provider-failure', message: `Failed at ${URLS}`, retryable: false },
  result: null,
  durationMs: null,
};

describe('TurnView with long unbroken text', () => {
  it('lets the message, the reply and the failure wrap anywhere inside the panel', () => {
    render(
      <TurnView
        turn={TURN}
        turnKey="t"
        cwd={null}
        latest={false}
        isOpen={() => false}
        onToggle={vi.fn()}
        onSuggest={vi.fn()}
        onRetry={vi.fn()}
        retryDisabled={false}
        permission={{ allowSession: false, onReply: vi.fn() }}
      />,
    );
    const mine = screen.getByText(`Use these ${URLS}`);
    const reply = screen.getByText(`Looking at ${URLS}`);
    const failure = screen.getByText('Failed').parentElement?.querySelector('p');
    const unwrapped = [mine, reply, failure]
      .filter((element) => !element?.classList.contains('wrap-anywhere'))
      .map((element) => element?.textContent ?? 'missing');
    expect(unwrapped).toEqual([]);
  });

  it('lets a long next prompt wrap inside the column', () => {
    const next = `Open ${URLS}`;
    const reply = `Done.\n\n\`\`\`frisket-next\n${next}\n\`\`\``;
    render(
      <TurnView
        turn={{
          ...TURN,
          status: 'completed',
          error: null,
          blocks: [{ kind: 'text', text: reply }],
        }}
        turnKey="t"
        cwd={null}
        latest
        isOpen={() => false}
        onToggle={vi.fn()}
        onSuggest={vi.fn()}
        onRetry={vi.fn()}
        retryDisabled={false}
        permission={{ allowSession: false, onReply: vi.fn() }}
      />,
    );
    expect(screen.getByText(next).classList.contains('wrap-anywhere')).toBe(true);
  });
});
