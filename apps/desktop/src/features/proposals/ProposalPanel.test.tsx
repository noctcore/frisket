// @vitest-environment happy-dom
import type { MethodName, Proposal } from '@frisket/contracts';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import { SidecarRequestError, type SidecarSignal } from '../../lib/transport.ts';
import { ProposalPanel } from './ProposalPanel.tsx';

const PATCH = `diff --git a/app/src/Hero.tsx b/app/src/Hero.tsx
index a0232e9..cd4e54e 100644
--- a/app/src/Hero.tsx
+++ b/app/src/Hero.tsx
@@ -1,2 +1,2 @@
-<Button className="h-10 px-5">
+<Button className="h-12 px-5 w-full sm:w-auto">
 export const size = 48;
diff --git a/app/src/old.css b/app/src/old.css
deleted file mode 100644
index a2fab4d..0000000
--- a/app/src/old.css
+++ /dev/null
@@ -1 +0,0 @@
-.hero { color: red; }
diff --git a/app/src/new.css b/app/src/new.css
new file mode 100644
index 0000000..a2fab4d
--- /dev/null
+++ b/app/src/new.css
@@ -0,0 +1 @@
+.hero { color: red; }
diff --git a/app/src/added.ts b/app/src/added.ts
new file mode 100644
index 0000000..45b983b
--- /dev/null
+++ b/app/src/added.ts
@@ -0,0 +1 @@
+export const added = true;
`;

const PROPOSAL: Proposal = {
  id: 'proposal-0001',
  projectId: 'ledgerly',
  status: 'pending',
  prompt: 'Make the hero button 48 px tall on phones',
  createdAt: '2026-12-19T10:00:00.000Z',
  view: 'proposed',
  files: [
    { path: 'app/src/Hero.tsx', change: 'modified' },
    { path: 'app/src/old.css', change: 'deleted' },
    { path: 'app/src/new.css', change: 'added' },
    { path: 'app/src/added.ts', change: 'added' },
  ],
  patch: PATCH,
  patchTruncated: false,
  changesIgnoreRules: false,
  recovered: false,
};

type Answer = (params: unknown) => unknown;

/** A sidecar with one proposal waiting; `answers` overrides what a method does. */
function mount(answers: Partial<Record<MethodName, Answer>> = {}, proposal = PROPOSAL) {
  const calls: [MethodName, unknown][] = [];
  const listeners = new Set<(signal: SidecarSignal) => void>();
  let waiting: Proposal | null = proposal;
  const defaults: Partial<Record<MethodName, Answer>> = {
    'proposals.list': () => ({ proposals: waiting === null ? [] : [waiting] }),
    'proposals.apply': () => {
      waiting = null;
      return { commit: 'abcdef1234567890abcdef1234567890abcdef12' };
    },
    'proposals.discard': () => {
      waiting = null;
      return {};
    },
    'proposals.compare': (params) => ({
      proposal: { ...proposal, view: (params as { show: string }).show },
    }),
  };
  const client = new SidecarClient({
    name: 'test',
    request: (method, params) => {
      calls.push([method, params]);
      const answer = answers[method] ?? defaults[method];
      if (answer === undefined) return Promise.reject(new Error(`unexpected ${method}`));
      try {
        return Promise.resolve(answer(params));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const emit = (event: unknown) => {
    act(() => {
      for (const listener of listeners) listener({ channel: 'event', payload: event });
    });
  };
  render(
    <>
      <input aria-label="Some field" />
      <button type="button">Elsewhere</button>
      <ProposalPanel client={client} projectId="ledgerly" />
    </>,
  );
  const sent = (method: MethodName) => calls.filter(([name]) => name === method);
  return { calls, sent, emit, user: userEvent.setup() };
}

const panel = () => screen.getByRole('region', { name: 'Proposal' });
const announced = () => panel().querySelector('[aria-live="polite"]')?.textContent ?? '';

describe('ProposalPanel', () => {
  it('wraps a long sidecar error inside the column', async () => {
    const long = `refused at ${'x'.repeat(160)}`;
    const { user } = mount({
      'proposals.apply': () => {
        throw new SidecarRequestError('project-error', long);
      },
    });
    await user.click(await screen.findByRole('button', { name: /^Apply/ }));
    const shown = await screen.findAllByText(long, { exact: false });
    const notice = shown.find((element) => element.closest('[aria-live]') === null);
    expect(notice?.classList.contains('wrap-anywhere')).toBe(true);
  });

  it('wraps a load error inside the column', async () => {
    mount({
      'proposals.list': () => {
        throw new Error(`no read ${'y'.repeat(160)}`);
      },
    });
    const text = await screen.findByText(/The proposals could not be read/);
    expect(text.classList.contains('wrap-anywhere')).toBe(true);
  });

  it('wraps a quoted request of long unbroken URLs inside the column', async () => {
    const url = `https://cdn.discordapp.com/attachments/1234567890/987654321/${'a'.repeat(120)}.png?ex=1`;
    mount({}, { ...PROPOSAL, prompt: `Match ${url} and ${url}` });
    const quoted = await screen.findByText(`Match ${url} and ${url}`);
    expect(quoted.closest('p')?.classList.contains('wrap-anywhere')).toBe(true);
  });

  it('renders added, deleted, changed and renamed files with +/- gutters and spoken words', async () => {
    mount();
    const list = await screen.findByRole('list', { name: 'Changed files' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => (row.querySelector('button') ?? row).textContent)).toEqual([
      'Changedapp/src/Hero.tsx+1 -1, 1 line added, 1 line removed',
      'Renamedapp/src/old.css→ to app/src/new.csssame content',
      'Addedapp/src/added.ts+1, 1 line added',
    ]);
    // A rename with the same content has nothing to open.
    const renamed = rows[1];
    if (renamed === undefined) throw new Error('no renamed row');
    expect(within(renamed).queryByRole('button')).toBeNull();
    // A diff this small starts open whole.
    expect(
      within(list)
        .getAllByRole('button')
        .map((row) => row.getAttribute('aria-expanded')),
    ).toEqual(['true', 'true']);
    expect(
      within(list)
        .getAllByText(/^Lines? \d/)
        .map((label) => label.textContent),
    ).toEqual(['Lines 1 to 2', 'Line 1']);
    const added = list.querySelector('[data-kind="added"]');
    expect(list.querySelectorAll('[data-kind]')).toHaveLength(4);
    // The sign and a word say what the line is, not only its tint.
    expect(added?.textContent).toContain('+Added: <Button className="h-12 px-5 w-full sm:w-auto">');
    expect(list.querySelector('[data-kind="removed"]')?.textContent).toContain('-Removed: ');
    expect(screen.getByText(/4 files/)).toBeTruthy();
  });

  it('applies with the button, then empties and notes the commit', async () => {
    const { sent, user } = mount();
    await user.click(await screen.findByRole('button', { name: /^Apply/ }));
    await screen.findByText('Nothing waiting for review');
    expect(sent('proposals.apply')).toEqual([
      ['proposals.apply', { projectId: 'ledgerly', proposalId: 'proposal-0001' }],
    ]);
    expect(announced()).toBe('Applied as commit abcdef1.');
    // The empty panel keeps the outcome in view.
    expect(
      within(panel()).getByText('Applied as commit abcdef1.', { selector: 'span' }),
    ).toBeTruthy();
    // The Apply button is gone, so focus stays in the panel on its heading.
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Proposal' }));
    });
  });

  it('keeps the proposal and says why when Apply fails', async () => {
    const { user } = mount({
      'proposals.apply': () => {
        throw new SidecarRequestError(
          'project-error',
          'This proposal cannot be applied: a commit after the turn changed app/src/Hero.tsx',
          'proposal-conflict',
        );
      },
    });
    const apply = await screen.findByRole('button', { name: /^Apply/ });
    await user.click(apply);
    await screen.findByText(/a commit after the turn changed app\/src\/Hero.tsx/, {
      selector: 'span',
    });
    expect(screen.getByRole('list', { name: 'Changed files' })).toBeTruthy();
    expect(announced()).toMatch(/^Apply failed: /);
    expect(apply).toHaveProperty('disabled', false);
  });

  it('compares with the pre-turn files and shows the proposal again', async () => {
    const { sent, user } = mount();
    await user.click(await screen.findByRole('button', { name: 'Compare' }));
    const compare = screen.getByRole('button', { name: 'Compare' });
    await waitFor(() => {
      expect(compare.getAttribute('aria-pressed')).toBe('true');
    });
    expect(within(panel()).getByText('Showing before the change')).toBeTruthy();
    expect(announced()).toBe('Comparing: the proofs show the project before the change.');
    await user.click(compare);
    await waitFor(() => {
      expect(compare.getAttribute('aria-pressed')).toBe('false');
    });
    expect(within(panel()).queryByText('Showing before the change')).toBeNull();
    expect(sent('proposals.compare').map(([, params]) => params)).toEqual([
      { projectId: 'ledgerly', proposalId: 'proposal-0001', show: 'pre-turn' },
      { projectId: 'ledgerly', proposalId: 'proposal-0001', show: 'proposed' },
    ]);
  });

  it('discards, and asks before writing over edits made after the turn', async () => {
    let refuse = true;
    const { sent, user } = mount({
      'proposals.discard': (params) => {
        if (refuse && (params as { overwrite?: boolean }).overwrite !== true) {
          throw new SidecarRequestError(
            'project-error',
            'Files changed after the turn: app/src/Hero.tsx',
            'proposal-conflict',
          );
        }
        return {};
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    const question = await screen.findByRole('group', {
      name: /You edited files after this change/,
    });
    expect(document.activeElement).toBe(question);
    expect(within(question).getByText('app/src/Hero.tsx').classList.contains('wrap-anywhere')).toBe(
      true,
    );
    // While the question is open only its own two answers act on the proposal.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Compare/ }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' }).disabled).toBe(true);
    await user.click(within(question).getByRole('button', { name: 'Keep the edits' }));
    expect(screen.queryByRole('group')).toBeNull();
    // Answered, focus goes back to Discard, where the question came from.
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Discard' }));
    });

    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(await screen.findByRole('button', { name: 'Discard and lose the edits' }));
    await screen.findByText('Nothing waiting for review');
    expect(sent('proposals.discard').map(([, params]) => params)).toEqual([
      { projectId: 'ledgerly', proposalId: 'proposal-0001' },
      { projectId: 'ledgerly', proposalId: 'proposal-0001' },
      { projectId: 'ledgerly', proposalId: 'proposal-0001', overwrite: true },
    ]);
    expect(announced()).toMatch(/over the later edits/);
    refuse = false;
  });

  it('applies on Command or Control+Enter, but not while typing, from another control or unseen', async () => {
    const { sent, user } = mount();
    await screen.findByRole('list', { name: 'Changed files' });
    await user.click(screen.getByRole('textbox', { name: 'Some field' }));
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(sent('proposals.apply')).toHaveLength(0);
    // A control in another part of the screen keeps its own keys.
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(sent('proposals.apply')).toHaveLength(0);
    (document.activeElement as HTMLElement).blur();
    // With nothing focused, only while Apply shows: here it is scrolled out of the window.
    const apply = screen.getByRole('button', { name: /^Apply/ });
    vi.spyOn(apply, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 2000, 120, 36));
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(sent('proposals.apply')).toHaveLength(0);
    vi.spyOn(apply, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 120, 36));
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(sent('proposals.apply')).toHaveLength(1);
    });
  });

  it('lists again after a turn and notes what Apply directly did', async () => {
    const { sent, emit } = mount();
    await screen.findByRole('list', { name: 'Changed files' });
    emit({
      type: 'proposals.changed',
      projectId: 'ledgerly',
      prompt: PROPOSAL.prompt,
      applyError: 'a commit after the turn changed app/src/Hero.tsx',
    });
    await waitFor(() => {
      expect(sent('proposals.list')).toHaveLength(2);
    });
    expect(announced()).toMatch(/^Apply directly failed, so the change waits as a proposal/);
  });

  it('starts a large file collapsed and renders it in batches when opened', async () => {
    const added = Array.from({ length: 700 }, (_, index) => `+line ${String(index + 1)}`);
    const patch = [
      'diff --git a/app/src/big.ts b/app/src/big.ts',
      'new file mode 100644',
      'index 0000000..45b983b',
      '--- /dev/null',
      '+++ b/app/src/big.ts',
      '@@ -0,0 +1,700 @@',
      ...added,
      '',
    ].join('\n');
    const { user } = mount(
      {},
      {
        ...PROPOSAL,
        files: [{ path: 'app/src/big.ts', change: 'added' }],
        patch,
      },
    );
    const row = await screen.findByRole('button', { name: /big\.ts/ });
    expect(row.getAttribute('aria-expanded')).toBe('false');
    await user.click(row);
    const list = screen.getByRole('list', { name: 'Changed files' });
    expect(list.querySelectorAll('[data-kind="added"]')).toHaveLength(300);
    expect(within(list).getByText('400 more lines not shown.')).toBeTruthy();
    await user.click(within(list).getByRole('button', { name: 'Show 300 more' }));
    expect(list.querySelectorAll('[data-kind="added"]')).toHaveLength(600);
  });

  it('offers only Discard for a turn that could not be captured', async () => {
    mount({}, { ...PROPOSAL, status: 'failed', files: [], patch: '' });
    await screen.findByText(/could not be captured/);
    expect(screen.getByRole('button', { name: /^Apply/ })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Compare' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveProperty('disabled', false);
  });
});
