// @vitest-environment happy-dom
import type { DevServerStatus, MethodName } from '@frisket/contracts';
import { DEFAULT_PROOF_DEVICES } from '@frisket/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import { selectModeStore } from '../selection/select-mode.ts';
import type { SidecarSignal } from '../../lib/transport.ts';
import { Workspace } from './Workspace.tsx';

const status = (patch: Partial<DevServerStatus>): DevServerStatus => ({
  projectId: 'ledgerly',
  state: 'starting',
  url: null,
  port: null,
  restarts: 0,
  packageManager: 'pnpm',
  failure: null,
  ...patch,
});

const RUNNING = status({ state: 'running', url: 'http://127.0.0.1:5199/', port: 5199 });
const ORIGIN = 'http://127.0.0.1:5199';
const SELECT = {
  frisket: 1,
  type: 'select',
  stamp: 'src/sections/Hero.tsx:42:7',
  index: 0,
  tag: 'a',
  component: 'Hero',
  rect: { x: 10, y: 20, width: 120, height: 40 },
  text: 'Open an account',
  styles: [],
};

const STORED = {
  id: 'comment-1',
  element: {
    stamp: 'src/sections/Header.tsx:18:9',
    index: 0,
    device: 'tablet',
    tag: 'button',
    component: null,
    text: '',
  },
  text: 'Two bars read as a pause icon.',
  createdAt: '2026-12-19T10:00:00.000Z',
  sentAt: null,
  resolvedAt: null,
};

/** A second open comment, on another element of the tablet proof. */
const FOOTER = {
  ...STORED,
  id: 'comment-3',
  element: {
    ...STORED.element,
    stamp: 'src/sections/Footer.tsx:5:3',
    tag: 'a',
    component: 'Footer',
  },
  text: 'The footer link is too faint.',
};

/** What the fake sidecar answers for the comment methods, over the comments the project holds. */
function commentAnswer(method: MethodName, params: unknown, stored: readonly object[]): unknown {
  const { element, text, resolved, commentId } = params as {
    element?: unknown;
    text?: string;
    resolved?: boolean;
    commentId?: string;
  };
  if (method === 'comments.list') return { comments: stored };
  if (method === 'comments.add') {
    return { comment: { ...STORED, id: 'comment-2', element, text } };
  }
  if (method === 'comments.resolve') {
    const comment = stored.find((each) => (each as { id: string }).id === commentId) ?? STORED;
    return { comment: { ...comment, resolvedAt: resolved === true ? STORED.createdAt : null } };
  }
  if (method === 'comments.remove') return {};
  return undefined;
}

function mount(
  initial: DevServerStatus = status({}),
  stored: readonly object[] = [STORED],
  select = true,
) {
  selectModeStore.set('ledgerly', select);
  const calls: [MethodName, unknown][] = [];
  const listeners = new Set<(signal: SidecarSignal) => void>();
  const client = new SidecarClient({
    name: 'test',
    request: (method, params) => {
      calls.push([method, params]);
      if (method === 'projects.readFile') {
        return Promise.resolve({ path: 'app/src/App.tsx', text: 'export function App() {\n}\n' });
      }
      if (method === 'proposals.list') return Promise.resolve({ proposals: [] });
      const comments = commentAnswer(method, params, stored);
      if (comments !== undefined) return Promise.resolve(comments);
      return Promise.resolve({ status: initial });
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
  const view = render(
    <Workspace client={client} projectId="ledgerly" devices={DEFAULT_PROOF_DEVICES} />,
  );
  return { calls, emit, view, methods: () => calls.map(([method]) => method) };
}

const frames = () => document.querySelectorAll('iframe');
/** The text of the live regions: the canvas's state and the inspector's selection. */
const statusText = () =>
  screen
    .getAllByRole('status')
    .map((region) => region.textContent)
    .join('\n');

/** A `message` event as a frame's window would send it. */
function post(data: unknown, source: unknown, origin = ORIGIN): void {
  window.dispatchEvent(new MessageEvent('message', { data, origin, source: source as Window }));
}

/**
 * The test DOM does not load frame pages, so each frame gets a stand-in window that records what
 * the shell posts to it; the gate compares a message's source with these.
 */
function frameWindows() {
  return [...frames()].map((frame) => {
    const target = { postMessage: vi.fn<(message: unknown, origin: string) => void>() };
    Object.defineProperty(frame, 'contentWindow', { value: target, configurable: true });
    return target;
  });
}

const realError = console.error.bind(console);

beforeEach(() => {
  window.localStorage.clear();
  // The test DOM does not load frame pages and reports each one; nothing else is muted.
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (!String(args[0]).includes('Iframe page loading is disabled')) realError(...args);
  });
});
afterEach(() => {
  cleanup();
  selectModeStore.set('ledgerly', false);
  vi.restoreAllMocks();
});

describe('Workspace', () => {
  it('starts the dev server and shows one starting state until it runs', async () => {
    const { methods, emit } = mount();
    await waitFor(() => {
      expect(methods()).toContain('devserver.start');
    });
    expect(statusText()).toContain('Starting the dev server');
    emit({ type: 'devserver.status', status: status({ state: 'installing' }) });
    expect(statusText()).toContain('Installing the dependencies');
    expect(frames()).toHaveLength(0);
  });

  it('shows desktop, tablet and mobile frames of the loopback server, sandboxed', async () => {
    const { emit } = mount();
    emit({ type: 'devserver.status', status: RUNNING });
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const seen = [...frames()].map((frame) => [
      frame.getAttribute('src'),
      frame.getAttribute('width'),
      frame.getAttribute('sandbox'),
    ]);
    expect(seen).toEqual(
      ['1440', '820', '390'].map((width) => [
        'http://127.0.0.1:5199/',
        width,
        'allow-scripts allow-same-origin',
      ]),
    );
    expect(screen.getByText('127.0.0.1:5199').textContent).toBe('Dev server: 127.0.0.1:5199');
  });

  it('refuses a server address that is not the loopback dev server', async () => {
    const { emit } = mount();
    emit({
      type: 'devserver.status',
      status: { ...RUNNING, url: 'http://localhost:5199/' },
    });
    expect(await screen.findByRole('alert', { name: 'The preview was blocked' })).toBeTruthy();
    expect(frames()).toHaveLength(0);
  });

  it('shows one failure state with the log tail when the server crashes, and starts again', async () => {
    const { emit, calls } = mount();
    emit({ type: 'devserver.status', status: RUNNING });
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    emit({
      type: 'devserver.status',
      status: status({
        state: 'failed',
        failure: {
          code: 'crashed',
          message: 'The dev server kept crashing.',
          lastLines: ['vite v7', 'Error: Cannot find module ./Hero'],
        },
      }),
    });
    const alert = screen.getByRole('alert', { name: 'The preview stopped' });
    expect(alert.textContent).toContain('Error: Cannot find module ./Hero');
    expect(frames()).toHaveLength(0);
    calls.length = 0;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start again' }));
    await waitFor(() => {
      expect(calls.map(([method]) => method)).toEqual(['devserver.stop', 'devserver.start']);
    });
  });

  it('keeps focus on the moved frame and its move control', async () => {
    mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Move Mobile earlier' }));
    const afterFirst = document.activeElement?.getAttribute('aria-label');
    await user.click(screen.getByRole('button', { name: 'Move Mobile earlier' }));
    const afterSecond = document.activeElement?.getAttribute('aria-label');
    expect([afterFirst, afterSecond]).toEqual(['Move Mobile earlier', 'Move Mobile later']);
    expect([...frames()].map((frame) => frame.getAttribute('width'))).toEqual([
      '390',
      '1440',
      '820',
    ]);
  });

  it('keeps hidden frames and zoom across a restart of the app', async () => {
    const first = mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Hide Tablet' }));
    await user.selectOptions(screen.getByLabelText('Desktop zoom'), '0.5');
    expect(frames()).toHaveLength(2);
    first.view.unmount();

    mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(2);
    });
    expect([...frames()].map((frame) => frame.getAttribute('width'))).toEqual(['1440', '390']);
    expect(screen.getByLabelText<HTMLSelectElement>('Desktop zoom').value).toBe('0.5');
    expect(screen.getByRole('button', { name: 'Tablet' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  describe('Select', () => {
    const selectButton = () => screen.getByRole('button', { name: /^Select/ });
    /**
     * Alt+S as a browser sends it. The test DOM answers AltGraph with the Alt key's state, so the
     * event says what a real one does: AltGraph is held only when the test says so.
     */
    const press = (
      target: Element,
      init: KeyboardEventInit & { modifierAltGraph?: boolean } = {},
    ) => {
      const event = new KeyboardEvent('keydown', {
        code: 'KeyS',
        altKey: true,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      event.getModifierState = (key: string) =>
        key === 'AltGraph' && init.modifierAltGraph === true;
      let taken = false;
      act(() => {
        taken = !target.dispatchEvent(event);
      });
      return !taken;
    };
    const modes = (target: ReturnType<typeof frameWindows>[number] | undefined) =>
      (target?.postMessage.mock.calls ?? [])
        .map(([message]) => message as { type?: string; select?: boolean })
        .filter((message) => message.type === 'mode')
        .map((message) => message.select);

    /** Each frame's overlay answers hello, as the current overlay does. */
    const announce = (windows: ReturnType<typeof frameWindows>) => {
      act(() => {
        for (const target of windows) post({ frisket: 1, type: 'ready', protocol: 2 }, target);
      });
    };

    it('is off by default: the proofs are told so, and a select message is ignored', async () => {
      mount(RUNNING, [STORED], false);
      await waitFor(() => {
        expect(frames()).toHaveLength(3);
      });
      const windows = frameWindows();
      for (const frame of frames()) fireEvent.load(frame);
      expect(selectButton().getAttribute('aria-pressed')).toBe('false');
      expect(selectButton().textContent).toContain('Off');
      expect(windows.map(modes)).toEqual([[false], [false], [false]]);
      announce(windows);
      act(() => {
        post(SELECT, windows[2]);
      });
      const inspector = screen.getByRole('complementary', { name: 'Inspector' });
      expect(inspector.textContent).toContain('Turn on Select to pick an element');
      expect(inspector.textContent).not.toContain('src/sections/Hero.tsx:42');
    });

    it('turns on to select, and turning it off clears the selection', async () => {
      mount(RUNNING, [STORED], false);
      await waitFor(() => {
        expect(frames()).toHaveLength(3);
      });
      const windows = frameWindows();
      for (const frame of frames()) fireEvent.load(frame);
      announce(windows);
      fireEvent.click(selectButton());
      expect(selectButton().getAttribute('aria-pressed')).toBe('true');
      expect(selectButton().textContent).toContain('On');
      expect(modes(windows[0])).toEqual([false, true]);
      act(() => {
        post(SELECT, windows[2]);
      });
      const inspector = screen.getByRole('complementary', { name: 'Inspector' });
      expect(inspector.textContent).toContain('src/sections/Hero.tsx:42');
      fireEvent.click(selectButton());
      expect(modes(windows[0])).toEqual([false, true, false]);
      expect(inspector.textContent).toContain('Turn on Select to pick an element');
      expect(inspector.textContent).not.toContain('src/sections/Hero.tsx:42');
    });

    it('flips with Alt+S and names the shortcut in its tooltip', async () => {
      mount(RUNNING, [STORED], false);
      await waitFor(() => {
        expect(frames()).toHaveLength(3);
      });
      expect(selectButton().getAttribute('aria-keyshortcuts')).toBe('Alt+S');
      fireEvent.keyDown(document.body, { code: 'KeyS' });
      expect(selectButton().getAttribute('aria-pressed')).toBe('false');
      press(document.body);
      expect(selectButton().getAttribute('aria-pressed')).toBe('true');
      press(document.body);
      expect(selectButton().getAttribute('aria-pressed')).toBe('false');
      fireEvent.pointerOver(selectButton(), { relatedTarget: document.body });
      expect((await screen.findByRole('tooltip')).textContent).toContain('Alt+S');
    });

    describe('the Alt+S shortcut', () => {
      const pressed = () => selectButton().getAttribute('aria-pressed');
      const typingPlaces = (): Element[] => {
        const textarea = document.createElement('textarea');
        const input = document.createElement('input');
        const editable = document.createElement('div');
        editable.setAttribute('contenteditable', 'true');
        document.body.append(textarea, input, editable);
        return [textarea, input, editable];
      };

      it('does not take the key where the person is typing', async () => {
        mount(RUNNING, [STORED], false);
        await waitFor(() => {
          expect(frames()).toHaveLength(3);
        });
        const places = typingPlaces();
        const taken = places.filter((place) => !press(place));
        expect(taken).toEqual([]);
        expect(pressed()).toBe('false');
        for (const place of places) place.remove();
      });

      it('leaves Ctrl+Alt+S, AltGr and an input method composition alone', async () => {
        mount(RUNNING, [STORED], false);
        await waitFor(() => {
          expect(frames()).toHaveLength(3);
        });
        const left = [
          press(document.body, { ctrlKey: true }),
          press(document.body, { modifierAltGraph: true }),
          press(document.body, { isComposing: true }),
          press(document.body, { shiftKey: true }),
          press(document.body, { metaKey: true }),
        ];
        expect(left).toEqual([true, true, true, true, true]);
        expect(pressed()).toBe('false');
        expect(press(document.body)).toBe(false);
        expect(pressed()).toBe('true');
      });
    });

    describe('a project with an older selection script', () => {
      const loadFrames = () => {
        const windows = frameWindows();
        for (const frame of frames()) fireEvent.load(frame);
        return windows;
      };
      const noticeGroup = () => screen.queryByRole('group', { name: 'Selection script' });

      it('keeps selecting working with Select off once its first selection shows what it is', async () => {
        const { calls } = mount(RUNNING, [STORED], false);
        await waitFor(() => {
          expect(frames()).toHaveLength(3);
        });
        const windows = loadFrames();
        // Loading alone proves nothing, however long the page takes.
        expect(noticeGroup()).toBeNull();
        // An older overlay never says ready and selects on its first click, even with Select off.
        act(() => {
          post(SELECT, windows[2]);
        });
        const notice = screen.getByRole('group', { name: 'Selection script' });
        expect(notice.textContent).toContain('selection script is out of date');
        const inspector = screen.getByRole('complementary', { name: 'Inspector' });
        expect(inspector.textContent).toContain('src/sections/Hero.tsx:42');
        fireEvent.click(within(notice).getByRole('button', { name: 'Update' }));
        await waitFor(() => {
          expect(calls).toContainEqual(['projects.updateOverlay', { projectId: 'ledgerly' }]);
        });
      });

      it('shows no notice for a frame that loaded a page with no overlay at all', async () => {
        mount(RUNNING, [STORED], false);
        await waitFor(() => {
          expect(frames()).toHaveLength(3);
        });
        // An external link, a non HTML page or the dev server's error page: loaded, silent.
        vi.useFakeTimers();
        loadFrames();
        act(() => {
          vi.advanceTimersByTime(60_000);
        });
        vi.useRealTimers();
        expect(noticeGroup()).toBeNull();
      });

      it('shows no notice and keeps the drop when the overlay says it is current', async () => {
        mount(RUNNING, [STORED], false);
        await waitFor(() => {
          expect(frames()).toHaveLength(3);
        });
        const windows = loadFrames();
        announce(windows);
        expect(noticeGroup()).toBeNull();
        act(() => {
          post(SELECT, windows[2]);
        });
        const inspector = screen.getByRole('complementary', { name: 'Inspector' });
        expect(inspector.textContent).not.toContain('src/sections/Hero.tsx:42');
        expect(noticeGroup()).toBeNull();
      });
    });

    it('is held on by Comment, which places its pin, and is as it was when Comment ends', async () => {
      const { calls } = mount(RUNNING, [STORED], false);
      await waitFor(() => {
        expect(frames()).toHaveLength(3);
      });
      const windows = frameWindows();
      fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
      await waitFor(() => {
        expect(selectButton().getAttribute('aria-pressed')).toBe('true');
      });
      act(() => {
        post(SELECT, windows[2]);
      });
      const field = screen.getByLabelText('Comment on Hero');
      fireEvent.change(field, { target: { value: 'Taller' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      await waitFor(() => {
        expect(calls.map(([method]) => method)).toContain('comments.add');
      });
      fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
      await waitFor(() => {
        expect(selectButton().getAttribute('aria-pressed')).toBe('false');
      });
    });
  });

  it('stops the dev server when the workspace closes', async () => {
    const { view, methods } = mount();
    view.unmount();
    await waitFor(() => {
      expect(methods()).toContain('devserver.stop');
    });
  });

  it('selects an element clicked in a proof, shows it in the others and opens its source', async () => {
    const { calls } = mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const windows = frameWindows();
    const mobile = windows[2];
    const posts = windows.map((target) => target.postMessage);
    act(() => {
      post(SELECT, mobile);
    });
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    expect(inspector.textContent).toContain('Hero');
    expect(inspector.textContent).toContain('src/sections/Hero.tsx:42');
    expect(inspector.textContent).toContain('120 by 40 pixels');
    const show = { frisket: 1, type: 'show', stamp: SELECT.stamp, index: 0 };
    for (const post of posts) expect(post).toHaveBeenCalledWith(show, ORIGIN);

    const user = userEvent.setup();
    await user.keyboard('{Escape}');
    expect(inspector.textContent).toContain('Click an element in any proof');
    expect(posts[0]).toHaveBeenLastCalledWith({ ...show, stamp: null }, ORIGIN);
    act(() => {
      post(SELECT, mobile);
    });
    await user.click(screen.getByRole('button', { name: /Show in Code/ }));
    const code = await screen.findByRole('region', {
      name: 'Contents of app/src/sections/Hero.tsx',
    });
    expect(code).toBeTruthy();
    expect(calls).toContainEqual([
      'projects.readFile',
      { projectId: 'ledgerly', path: 'app/src/sections/Hero.tsx' },
    ]);

    // Never a wildcard target.
    const targets = posts.flatMap((post) => post.mock.calls.map((call) => call[1]));
    expect(targets.filter((target) => target !== ORIGIN)).toEqual([]);
  });

  it('leaves Escape to a focused field, a picker or an open dialog', async () => {
    mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const mobile = frameWindows()[2];
    act(() => {
      post(SELECT, mobile);
    });
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    const field = document.createElement('textarea');
    const picker = screen.getByLabelText('Desktop zoom');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    const inDialog = document.createElement('button');
    dialog.append(inDialog);
    document.body.append(field, dialog);
    const escape = (target: Element) => {
      act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
    };
    try {
      for (const target of [field, picker, inDialog, document.body]) escape(target);
      expect(inspector.textContent).toContain('Hero');
      dialog.remove();
      escape(document.body);
      expect(inspector.textContent).toContain('Click an element in any proof');
    } finally {
      field.remove();
      dialog.remove();
    }
  });

  it('clears the selection when the shown proofs lose it, whatever a hidden proof last said', async () => {
    mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const [desktop, tablet, mobile] = frameWindows();
    const rect = { frisket: 1, type: 'rect', stamp: SELECT.stamp, index: 0 };
    act(() => {
      post(SELECT, desktop);
      post({ ...rect, rect: SELECT.rect, text: SELECT.text }, tablet);
      post({ ...rect, rect: SELECT.rect, text: SELECT.text }, mobile);
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Hide Mobile' }));
    act(() => {
      post({ ...rect, rect: null, text: '' }, desktop);
      post({ ...rect, rect: null, text: '' }, tablet);
    });
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    expect(inspector.textContent).toContain('Click an element in any proof');
  });

  it('ignores selection messages from another origin or window', async () => {
    mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const mobile = frameWindows()[2];
    act(() => {
      post(SELECT, mobile, 'http://127.0.0.1:5200');
      post(SELECT, window);
      post({ ...SELECT, frisket: 2 }, mobile);
    });
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    expect(inspector.textContent).toContain('Click an element in any proof');
  });

  it('shows the entry component read only in the Code view', async () => {
    const { calls } = mount(RUNNING);
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Code' }));
    const code = await screen.findByRole('region', { name: 'Contents of app/src/App.tsx' });
    expect(code.textContent).toContain('export function App() {');
    expect(calls).toContainEqual([
      'projects.readFile',
      { projectId: 'ledgerly', path: 'app/src/App.tsx' },
    ]);
  });

  it('pins comments on the proofs, marks one orphaned, and resolves it in the file', async () => {
    const { calls } = mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const [desktop, tablet, mobile] = frameWindows();
    // A loaded frame is told which elements carry comments.
    for (const frame of frames()) fireEvent.load(frame);
    const pins = { frisket: 1, type: 'pins', pins: [{ stamp: STORED.element.stamp, index: 0 }] };
    await waitFor(() => {
      expect(tablet?.postMessage).toHaveBeenCalledWith(pins, ORIGIN);
    });
    const answer = (rect: unknown) => ({
      frisket: 1,
      type: 'pinRects',
      pins: [{ stamp: STORED.element.stamp, index: 0, rect }],
    });
    // The test DOM measures no width, so the tablet is shown at a fixed zoom to draw its pins.
    fireEvent.change(screen.getByLabelText('Tablet zoom'), { target: { value: '0.5' } });
    act(() => {
      post(answer({ x: 10, y: 10, width: 26, height: 10 }), tablet);
      post(answer(null), desktop);
    });
    fireEvent.click(screen.getByRole('button', { name: /^Comment 1 on Button: Two bars/ }));
    const card = screen.getByRole('group', { name: 'Comment 1 on Button' });
    expect(card.textContent).toContain('Two bars read as a pause icon.');
    // Gone from every proof that answered: no pin, and the list says so instead of dropping it.
    act(() => {
      post(answer(null), tablet);
      post(answer(null), mobile);
    });
    expect(screen.queryByRole('button', { name: /^Comment 1 on Button/ })).toBeNull();
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    expect(inspector.textContent).toContain('Element not found in any proof.');
    expect(inspector.textContent).toContain('Two bars read as a pause icon.');
    // Resolving goes to the sidecar, which keeps the comment in the file.
    fireEvent.click(within(inspector).getByRole('button', { name: /^Resolve comment/ }));
    await waitFor(() => {
      expect(calls).toContainEqual([
        'comments.resolve',
        { projectId: 'ledgerly', commentId: 'comment-1', resolved: true },
      ]);
    });
  });

  it('opens the composer on a click in comment mode, saves on Enter and closes on Escape', async () => {
    const { calls } = mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const mobile = frameWindows()[2];
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    expect(statusText()).toContain('Click an element to pin a comment.');
    // The click goes through the same gate: one from a window that is not a proof is dropped.
    act(() => {
      post(SELECT, window);
    });
    expect(screen.queryByLabelText('Comment on Hero')).toBeNull();
    act(() => {
      post(SELECT, mobile);
    });
    const field = screen.getByLabelText('Comment on Hero');
    await waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
    fireEvent.change(field, { target: { value: 'Draft' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByLabelText('Comment on Hero')).toBeNull();
    expect(calls.map(([method]) => method)).not.toContain('comments.add');
    // Escape again, with nothing open or selected, leaves comment mode.
    act(() => {
      post({ frisket: 1, type: 'clear' }, mobile);
    });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Comment' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));

    act(() => {
      post(SELECT, mobile);
    });
    const again = screen.getByLabelText('Comment on Hero');
    fireEvent.change(again, { target: { value: 'Make it 48 px tall' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    await waitFor(() => {
      expect(calls).toContainEqual([
        'comments.add',
        {
          projectId: 'ledgerly',
          element: {
            stamp: SELECT.stamp,
            index: 0,
            device: 'mobile',
            tag: 'a',
            component: 'Hero',
            text: 'Open an account',
          },
          text: 'Make it 48 px tall',
        },
      ]);
    });
  });
  it('asks before Remove deletes a comment, and moves focus to the row that takes its place', async () => {
    const { methods } = mount(RUNNING, [STORED, FOOTER]);
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    const trash = await within(inspector).findByRole('button', {
      name: 'Remove comment 1 on button',
    });
    // The first press only asks; Keep takes focus, so a second press or Enter removes nothing.
    fireEvent.click(trash);
    expect(methods()).not.toContain('comments.remove');
    const keep = within(inspector).getByRole('button', { name: 'Keep' });
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    expect(within(inspector).queryByRole('button', { name: 'Keep' })).toBeNull();
    expect(document.activeElement).toBe(trash);
    expect(methods()).not.toContain('comments.remove');
    // Escape in the question keeps the comment too.
    fireEvent.click(trash);
    fireEvent.keyDown(within(inspector).getByRole('button', { name: 'Keep' }), { key: 'Escape' });
    expect(within(inspector).queryByRole('button', { name: 'Keep' })).toBeNull();
    fireEvent.click(trash);
    fireEvent.click(within(inspector).getByRole('button', { name: 'Remove' }));
    // The footer comment is now the first row; focus lands on it, not on the page.
    const next = await within(inspector).findByRole('checkbox', {
      name: 'Send comment 1 on footer',
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(next);
    });
    expect(methods()).toContain('comments.remove');
  });

  it('moves focus to the next row after Resolve and Reopen in the list', async () => {
    mount(RUNNING, [STORED, FOOTER]);
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    await within(inspector).findByRole('checkbox', { name: 'Send comment 2 on footer' });
    fireEvent.click(
      within(inspector).getAllByRole('button', { name: /^Resolve comment/ })[0] as Element,
    );
    const footer = await within(inspector).findByRole('checkbox', {
      name: 'Send comment 1 on footer',
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(footer);
    });
    // Resolving the last open comment leaves the section itself focused.
    fireEvent.click(within(inspector).getByRole('button', { name: /^Resolve comment/ }));
    const section = within(inspector).getByRole('region', { name: /^Comments/ });
    await waitFor(() => {
      expect(document.activeElement).toBe(section);
    });
    // Reopen moves focus to the resolved row that takes its place.
    const [first, second] = within(inspector).getAllByRole('button', {
      name: /^Reopen resolved comment/,
    });
    fireEvent.click(first as Element);
    await waitFor(() => {
      expect(
        within(inspector).getAllByRole('button', { name: /^Reopen resolved comment/ }),
      ).toHaveLength(1);
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(second);
    });
  });

  it('returns focus to the pin when its card closes, and to the next pin after Resolve', async () => {
    mount(RUNNING, [STORED, FOOTER]);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const tablet = frameWindows()[1];
    fireEvent.change(screen.getByLabelText('Tablet zoom'), { target: { value: '0.5' } });
    act(() => {
      post(
        {
          frisket: 1,
          type: 'pinRects',
          pins: [
            {
              stamp: STORED.element.stamp,
              index: 0,
              rect: { x: 10, y: 10, width: 26, height: 10 },
            },
            {
              stamp: FOOTER.element.stamp,
              index: 0,
              rect: { x: 10, y: 90, width: 26, height: 10 },
            },
          ],
        },
        tablet,
      );
    });
    const pin = await screen.findByRole('button', { name: /^Comment 1 on Button: Two bars/ });
    fireEvent.click(pin);
    fireEvent.click(screen.getByRole('button', { name: 'Close the comment' }));
    expect(screen.queryByRole('group', { name: 'Comment 1 on Button' })).toBeNull();
    expect(document.activeElement).toBe(pin);
    // Escape closes it the same way.
    fireEvent.click(pin);
    fireEvent.keyDown(screen.getByRole('group', { name: 'Comment 1 on Button' }), {
      key: 'Escape',
    });
    expect(document.activeElement).toBe(pin);
    // Resolving on the card takes the pin away; focus moves to the pin after it.
    fireEvent.click(pin);
    const card = screen.getByRole('group', { name: 'Comment 1 on Button' });
    fireEvent.click(within(card).getByRole('button', { name: 'Resolve' }));
    const footerPin = await screen.findByRole('button', { name: /^Comment 1 on Footer/ });
    await waitFor(() => {
      expect(document.activeElement).toBe(footerPin);
    });
  });
});
