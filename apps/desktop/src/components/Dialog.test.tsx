// @vitest-environment happy-dom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog.tsx';
import { useTopModal } from './modal-stack.ts';

interface SceneOptions {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly autofocus?: boolean;
}

function scene({ open, onClose, autofocus = false }: SceneOptions) {
  return (
    <>
      <button type="button">Discard proposal</button>
      <button type="button">Elsewhere</button>
      <Dialog
        open={open}
        onClose={onClose}
        title="Discard this proposal?"
        description="The diff goes away."
        footer={
          <>
            <button type="button">Keep it</button>
            <button type="button" data-autofocus={autofocus ? '' : undefined}>
              Discard
            </button>
          </>
        }
      />
    </>
  );
}

function setup(autofocus = false) {
  const onClose = vi.fn();
  const user = userEvent.setup();
  const view = render(scene({ open: false, onClose, autofocus }));
  const trigger = screen.getByRole('button', { name: 'Discard proposal' });
  trigger.focus();
  view.rerender(scene({ open: true, onClose, autofocus }));
  return { onClose, user, trigger, view };
}

describe('Dialog', () => {
  it('renders nothing while closed', () => {
    render(scene({ open: false, onClose: vi.fn() }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is named by its title and described by its description', () => {
    setup();
    const dialog = screen.getByRole('dialog', { name: 'Discard this proposal?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe('The diff goes away.');
  });

  it('moves focus in on open: the first focusable element, or the data-autofocus one', () => {
    setup();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('honours data-autofocus', () => {
    setup(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Discard' }));
  });

  it('traps Tab: from the last element it wraps to the first, and Shift+Tab wraps back', async () => {
    const { user } = setup(true);
    const close = screen.getByRole('button', { name: 'Close' });
    const last = screen.getByRole('button', { name: 'Discard' });
    await user.tab();
    expect(document.activeElement).toBe(close);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep it' }));
  });

  it('never lets Tab reach the page behind it', async () => {
    const { user } = setup();
    const dialog = screen.getByRole('dialog');
    for (let step = 0; step < 6; step += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it('asks to close on Escape and from the close button', async () => {
    const { user, onClose } = setup();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('gives focus back to the element that opened it when it closes', () => {
    const { onClose, trigger, view } = setup();
    expect(document.activeElement).not.toBe(trigger);
    view.rerender(scene({ open: false, onClose }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Dialog focus fallback', () => {
  function Scene({ open, withTrigger }: { readonly open: boolean; readonly withTrigger: boolean }) {
    return (
      <>
        {withTrigger ? <button type="button">Delete row</button> : null}
        <main id="main" tabIndex={-1}>
          Rows
        </main>
        <Dialog open={open} onClose={vi.fn()} title="Delete this row?" />
      </>
    );
  }

  it('sends focus to the main landmark when the trigger was removed while open', () => {
    const view = render(<Scene open={false} withTrigger />);
    screen.getByRole('button', { name: 'Delete row' }).focus();
    view.rerender(<Scene open withTrigger />);
    view.rerender(<Scene open withTrigger={false} />);
    view.rerender(<Scene open={false} withTrigger={false} />);
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('prefers the returnFocus ref over the main landmark', () => {
    const fallback = createRef<HTMLButtonElement>();
    function WithFallback({
      open,
      trigger,
    }: {
      readonly open: boolean;
      readonly trigger: boolean;
    }) {
      return (
        <>
          {trigger ? <button type="button">Remove</button> : null}
          <button ref={fallback} type="button">
            Add row
          </button>
          <main tabIndex={-1}>Rows</main>
          <Dialog open={open} onClose={vi.fn()} title="Remove?" returnFocus={fallback} />
        </>
      );
    }
    const view = render(<WithFallback open={false} trigger />);
    screen.getByRole('button', { name: 'Remove' }).focus();
    view.rerender(<WithFallback open trigger />);
    view.rerender(<WithFallback open trigger={false} />);
    view.rerender(<WithFallback open={false} trigger={false} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add row' }));
  });
});

describe('nested dialogs', () => {
  function nested(onOuter: () => void, onInner: () => void) {
    return (
      <Dialog open onClose={onOuter} title="Outer">
        <Dialog open onClose={onInner} title="Inner" />
      </Dialog>
    );
  }

  it('closes only the inner dialog on a native cancel', async () => {
    const onOuter = vi.fn();
    const onInner = vi.fn();
    await act(() => {
      render(nested(onOuter, onInner));
      return Promise.resolve();
    });
    fireEvent(
      screen.getByRole('dialog', { name: 'Inner', hidden: true }),
      new Event('cancel', { cancelable: true }),
    );
    expect(onInner).toHaveBeenCalledTimes(1);
    expect(onOuter).not.toHaveBeenCalled();
  });

  it('shows dialogs that open on the same render outer first, and focuses the inner one', async () => {
    const shown: string[] = [];
    const proto = HTMLDialogElement.prototype;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called back with the dialog as this
    const real = proto.showModal;
    proto.showModal = function showModal(this: HTMLDialogElement) {
      shown.push(this.textContent);
      real.call(this);
    };
    function Probe() {
      const top = useTopModal();
      return <output>{top?.textContent.includes('Inner') === true ? 'inner' : 'other'}</output>;
    }
    try {
      await act(() => {
        render(
          <>
            {nested(vi.fn(), vi.fn())}
            <Probe />
          </>,
        );
        return Promise.resolve();
      });
    } finally {
      proto.showModal = real;
    }
    const inner = screen.getByRole('dialog', { name: 'Inner', hidden: true });
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain('Outer');
    expect(shown[1]).not.toContain('Outer');
    expect(inner.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('inner');
  });

  it('keeps Tab inside the inner dialog without running the outer trap', async () => {
    const user = userEvent.setup();
    await act(() => {
      render(nested(vi.fn(), vi.fn()));
      return Promise.resolve();
    });
    const inner = screen.getByRole('dialog', { name: 'Inner', hidden: true });
    const close = within(inner).getByRole('button', { name: 'Close', hidden: true });
    expect(document.activeElement).toBe(close);
    await user.tab();
    expect(document.activeElement).toBe(close);
  });

  it('shows three nested dialogs in document order and focuses the innermost', async () => {
    const shown: string[] = [];
    const proto = HTMLDialogElement.prototype;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called back with the dialog as this
    const real = proto.showModal;
    proto.showModal = function showModal(this: HTMLDialogElement) {
      shown.push(this.querySelector('h2')?.textContent ?? '');
      real.call(this);
    };
    try {
      await act(() => {
        render(
          <Dialog open onClose={vi.fn()} title="A">
            <Dialog open onClose={vi.fn()} title="B">
              <Dialog open onClose={vi.fn()} title="C" />
            </Dialog>
          </Dialog>,
        );
        return Promise.resolve();
      });
    } finally {
      proto.showModal = real;
    }
    expect(shown).toEqual(['A', 'B', 'C']);
    const c = screen.getByRole('dialog', { name: 'C', hidden: true });
    expect(c.contains(document.activeElement)).toBe(true);
  });

  it('closing only the inner dialog returns focus inside the outer dialog', async () => {
    function Scene({ inner }: { readonly inner: boolean }) {
      return (
        <>
          <button type="button">Opener</button>
          <Dialog open onClose={vi.fn()} title="Outer">
            <button type="button" data-autofocus="">
              Outer field
            </button>
            <Dialog open={inner} onClose={vi.fn()} title="Inner" />
          </Dialog>
        </>
      );
    }
    const view = render(<Scene inner />);
    await act(() => Promise.resolve());
    view.rerender(<Scene inner={false} />);
    const dialogs = screen.getAllByRole('dialog', { hidden: true });
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]?.contains(document.activeElement)).toBe(true);
  });
});
