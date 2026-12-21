// @vitest-environment happy-dom
import {
  DEFAULT_SETTINGS,
  type DevServerStatus,
  type MethodName,
  type Proposal,
} from '@frisket/contracts';
import { DEFAULT_PROOF_DEVICES } from '@frisket/core';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import { SidecarRequestError, type SidecarSignal } from '../../lib/transport.ts';
import { Workspace } from '../proofs/Workspace.tsx';
import { selectModeStore } from '../selection/select-mode.ts';
import { CAPTURE_NOTES } from '../selection/selection.hooks.ts';
import { selectionStore } from '../selection/selection-store.ts';
import { COMMAND_BLOCKED } from './CommandField.hooks.ts';

const ORIGIN = 'http://127.0.0.1:5199';
const RUNNING: DevServerStatus = {
  projectId: 'ledgerly',
  state: 'running',
  url: `${ORIGIN}/`,
  port: 5199,
  restarts: 0,
  packageManager: 'pnpm',
  failure: null,
};
const CWD = '/Users/ada/ledgerly';
const STAMP = 'src/sections/Hero.tsx:42:7';
const SELECT = {
  frisket: 1,
  type: 'select',
  stamp: STAMP,
  index: 0,
  tag: 'a',
  component: null,
  rect: { x: 10, y: 20, width: 120, height: 40 },
  text: 'Open an account',
  styles: [{ name: 'font-weight', value: '500' }],
};

/** The start of a PNG of this size, as base64: the signature and the IHDR header. */
function pngBase64(width: number, height: number): string {
  const word = (value: number) => [
    value >>> 24,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ];
  const bytes = [
    ...[137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82],
    ...word(width),
    ...word(height),
    ...[8, 6, 0, 0, 0, 0, 0, 0, 0],
  ];
  return btoa(String.fromCharCode(...bytes));
}
const CROP = pngBase64(240, 80);
const THUMBNAIL = `data:image/png;base64,${pngBase64(120, 40)}`;

const PROPOSAL: Proposal = {
  id: 'proposal-0001',
  projectId: 'ledgerly',
  status: 'pending',
  prompt: 'Earlier',
  createdAt: '2026-12-19T10:00:00.000Z',
  view: 'proposed',
  files: [{ path: 'app/src/App.tsx', change: 'modified' }],
  patch: '',
  patchTruncated: false,
  changesIgnoreRules: false,
  recovered: false,
};

function mount(options: { proposals?: Proposal[]; refuse?: boolean } = {}) {
  let waiting = options.proposals ?? [];
  const calls: [MethodName, unknown][] = [];
  const listeners = new Set<(signal: SidecarSignal) => void>();
  const answers: Partial<Record<MethodName, () => unknown>> = {
    'devserver.start': () => ({ status: RUNNING }),
    'devserver.status': () => ({ status: RUNNING }),
    'devserver.stop': () => ({ status: RUNNING }),
    'settings.get': () => ({ settings: DEFAULT_SETTINGS, recovery: null }),
    'proposals.list': () => ({ proposals: waiting }),
    'proposals.discard': () => {
      waiting = [];
      return {};
    },
    'session.start': () => ({ sessionId: 'live-1', resumed: false }),
    'session.send': () => {
      if (options.refuse === true) {
        throw new SidecarRequestError('project-error', 'Apply or discard the waiting proposal.');
      }
      return { turnId: 1 };
    },
  };
  const client = new SidecarClient({
    name: 'test',
    request: (method, params) => {
      calls.push([method, params]);
      try {
        return Promise.resolve(answers[method]?.() ?? {});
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
  selectModeStore.set('ledgerly', true);
  render(
    <Workspace client={client} projectId="ledgerly" devices={DEFAULT_PROOF_DEVICES} cwd={CWD} />,
  );
  const sent = (method: MethodName) => calls.filter(([name]) => name === method);
  return { emit, sent, user: userEvent.setup() };
}

const frames = () => document.querySelectorAll('iframe');

/** Stand-in windows for the frames, recording what the shell posts to each. */
function frameWindows() {
  return [...frames()].map((frame) => {
    const target = { postMessage: vi.fn<(message: unknown, origin: string) => void>() };
    Object.defineProperty(frame, 'contentWindow', { value: target, configurable: true });
    return target;
  });
}

function post(data: unknown, source: unknown, origin = ORIGIN): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, origin, source: source as Window }));
  });
}

/** The capture requests the shell posted to a frame. */
const capturesTo = (target: { postMessage: ReturnType<typeof vi.fn> }) =>
  target.postMessage.mock.calls.filter(
    ([message]) => (message as { type?: string }).type === 'capture',
  ) as [{ id: string; stamp: string; index: number }, string][];

const field = () => screen.getByRole('textbox', { name: /^Change / });
const sendButton = () => screen.getByRole('button', { name: 'Send to the agent' });

/** Runs the dev server, gives the frames windows and selects the link in the mobile proof. */
async function selected(emit: (event: unknown) => void, older = false) {
  emit({ type: 'devserver.status', status: RUNNING });
  await waitFor(() => {
    expect(frames()).toHaveLength(3);
  });
  const windows = frameWindows();
  // The current overlay says ready; an older one only selects.
  if (!older) {
    for (const target of windows) post({ frisket: 1, type: 'ready', protocol: 2 }, target);
  }
  post(SELECT, windows[2]);
  await screen.findByText('src/sections/Hero.tsx:42');
  return windows;
}

const realError = console.error.bind(console);

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (!String(args[0]).includes('Iframe page loading is disabled')) realError(...args);
  });
});
afterEach(() => {
  selectModeStore.set('ledgerly', false);
  cleanup();
  selectionStore.clear();
  vi.restoreAllMocks();
});

describe('the inspector command field', () => {
  it('is disabled with a reason until an element is selected', () => {
    const { emit } = mount();
    emit({ type: 'devserver.status', status: RUNNING });
    expect((field() as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText(COMMAND_BLOCKED.noSelection)).toBeTruthy();
    expect(field().getAttribute('aria-describedby')).toContain(
      screen.getByText(COMMAND_BLOCKED.noSelection).id,
    );
  });

  it('asks the clicked proof for a crop and sends the command with the element and its crop', async () => {
    const { emit, sent, user } = mount();
    const windows = await selected(emit);
    expect((field() as HTMLTextAreaElement).disabled).toBe(false);
    // The label names the element the command is about.
    expect(screen.getByRole('textbox', { name: 'Change this link' })).toBe(field());

    await user.type(field(), 'Make this bolder{Enter}');
    const mobile = windows[2];
    if (mobile === undefined) throw new Error('no mobile frame');
    await waitFor(() => {
      expect(capturesTo(mobile)).toHaveLength(1);
    });
    const [request, target] = capturesTo(mobile)[0] ?? [];
    expect(target).toBe(ORIGIN);
    expect(request).toMatchObject({ frisket: 1, type: 'capture', stamp: STAMP, index: 0 });
    // Only the clicked proof is asked.
    expect(windows.slice(0, 2).flatMap(capturesTo)).toEqual([]);

    const answer = {
      frisket: 1,
      type: 'captured',
      id: request?.id,
      stamp: STAMP,
      index: 0,
      element: {
        text: 'Open an account',
        textCut: false,
        html: `<a data-src="${STAMP}">Open an account</a>`,
        htmlCut: true,
        styles: [{ name: 'font-weight', value: '600' }],
      },
      crop: {
        png: `data:image/png;base64,${CROP}`,
        width: 240,
        height: 80,
        thumbnail: THUMBNAIL,
      },
      cropFailure: null,
    };
    // An answer from another proof, or from another origin, does not count.
    post(answer, windows[0]);
    post(answer, mobile, 'http://127.0.0.1:5200');
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(sent('session.send')).toHaveLength(0);
    post(answer, mobile);

    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    expect(sent('session.start')[0]?.[1]).toMatchObject({ cwd: CWD, projectId: 'ledgerly' });
    expect(sent('session.send')[0]?.[1]).toEqual({
      sessionId: 'live-1',
      text: 'Make this bolder',
      selection: {
        stamp: STAMP,
        file: 'app/src/sections/Hero.tsx',
        line: 42,
        column: 7,
        tag: 'a',
        component: null,
        text: 'Open an account',
        html: `<a data-src="${STAMP}">Open an account</a>`,
        styles: [{ name: 'font-weight', value: '600' }],
        crop: { image: 1, width: 240, height: 80, thumbnail: THUMBNAIL },
        cropNote: null,
        trimmed: ['html'],
      },
      images: [{ mediaType: 'image/png', data: CROP }],
    });
    await waitFor(() => {
      expect((field() as HTMLTextAreaElement).value).toBe('');
    });

    // While the turn runs, drafting stays open and sending waits, with the reason.
    emit({
      type: 'session.event',
      event: { type: 'started', sessionId: 'live-1', turnId: 1 },
    });
    await screen.findByText(COMMAND_BLOCKED.running);
    await user.type(field(), 'Next{Enter}');
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(capturesTo(mobile)).toHaveLength(1);
  });

  it('sends without a crop from the Code view, and says why', async () => {
    const { emit, sent, user } = mount();
    await selected(emit);
    await user.click(screen.getByRole('radio', { name: 'Code' }));
    await user.type(field(), 'Fix the spacing{Enter}');
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    expect(sent('session.send')[0]?.[1]).toMatchObject({
      text: 'Fix the spacing',
      selection: {
        html: null,
        crop: null,
        cropNote: CAPTURE_NOTES.closed,
        text: 'Open an account',
      },
    });
    expect(sent('session.send')[0]?.[1]).not.toHaveProperty('images');
  });

  it('waits with a reason while a proposal waits, and sends once it is discarded', async () => {
    const { emit, sent, user } = mount({ proposals: [PROPOSAL] });
    const windows = await selected(emit);
    await screen.findByText(COMMAND_BLOCKED.proposal);
    expect(screen.getAllByText(COMMAND_BLOCKED.proposal)).toHaveLength(1);
    await user.type(field(), 'Make this bolder{Enter}');
    // Enter anyway says the reason again, in the live region.
    const [live] = screen.getAllByText(COMMAND_BLOCKED.proposal);
    expect(live?.closest('[aria-live]')?.getAttribute('aria-live')).toBe('polite');
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(windows.flatMap(capturesTo)).toEqual([]);
    expect(sent('session.send')).toHaveLength(0);
    // Discard in the proposal panel frees the field at once, without another look.
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(screen.queryByText(COMMAND_BLOCKED.proposal)).toBeNull();
    });
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('holds the selection script update while a proposal waits or the agent works', async () => {
    const { emit, sent, user } = mount({ proposals: [PROPOSAL] });
    await selected(emit, true);
    const notice = screen.getByRole('group', { name: 'Selection script' });
    const update = within(notice).getByRole('button', { name: 'Update' });
    expect((update as HTMLButtonElement).disabled).toBe(true);
    expect(within(notice).getByText(COMMAND_BLOCKED.proposal)).toBeTruthy();
    expect(update.getAttribute('aria-describedby')).toBe(
      within(notice).getByText(COMMAND_BLOCKED.proposal).id,
    );
    await user.click(update);
    expect(sent('projects.updateOverlay')).toHaveLength(0);
    // Discard frees it; a running turn holds it again.
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect((update as HTMLButtonElement).disabled).toBe(false);
    });
    // A turn needs a live session, which a command starts.
    await user.click(screen.getByRole('radio', { name: 'Code' }));
    await user.type(field(), 'Make this bolder{Enter}');
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    emit({ type: 'session.event', event: { type: 'started', sessionId: 'live-1', turnId: 1 } });
    await waitFor(() => {
      expect(within(notice).getByText(COMMAND_BLOCKED.running)).toBeTruthy();
    });
    expect((update as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the draft and shows why when the agent refuses the command', async () => {
    const { emit, user } = mount({ refuse: true });
    await selected(emit);
    await user.click(screen.getByRole('radio', { name: 'Code' }));
    await user.type(field(), 'Make this bolder{Enter}');
    // Shown under the field, read with it, and announced once.
    await waitFor(() => {
      expect(screen.getAllByText('Apply or discard the waiting proposal.')).toHaveLength(2);
    });
    const [live, shown] = screen.getAllByText('Apply or discard the waiting proposal.');
    expect(live?.closest('[aria-live]')?.getAttribute('aria-live')).toBe('polite');
    expect(field().getAttribute('aria-describedby')).toContain(shown?.id);
    expect((field() as HTMLTextAreaElement).value).toBe('Make this bolder');
  });
});
