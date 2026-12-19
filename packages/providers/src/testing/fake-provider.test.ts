import { describeProviderConformance } from './conformance.ts';
import { echoScript, FakeProvider, type FakeScript } from './fake-provider.ts';

/** The echo turn with one Write that needs approval first. */
const askingScript: FakeScript = (input) => [
  { type: 'permission', toolName: 'Write', input: { file_path: 'a.txt' } },
  ...echoScript(input),
];

let stuck: FakeProvider | null = null;

describeProviderConformance('fake', {
  createProvider: () => new FakeProvider({ stepDelayMs: 2 }),
  prompt: 'hello there',
  longPrompt: 'word '.repeat(500),
  cwd: process.cwd(),
  abortIgnoring: {
    createProvider: () => {
      stuck = new FakeProvider({
        stepDelayMs: 2,
        ignoreAbort: true,
        timeouts: { interruptMs: 50, disposeMs: 200 },
      });
      return stuck;
    },
    closeWithinMs: 400,
    workRunning: () => (stuck?.activeTurns ?? 0) > 0,
  },
  permissions: {
    createProvider: () => new FakeProvider({ stepDelayMs: 2, script: askingScript }),
    prompt: 'write a file',
    createShortTimeoutProvider: () =>
      new FakeProvider({ script: askingScript, timeouts: { permissionMs: 50 } }),
  },
});
