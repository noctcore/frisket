import { describeProviderConformance } from './conformance.ts';
import { FakeProvider } from './fake-provider.ts';

describeProviderConformance('fake', {
  createProvider: () => new FakeProvider({ stepDelayMs: 2 }),
  prompt: 'hello there',
  longPrompt: 'word '.repeat(500),
  cwd: process.cwd(),
  abortIgnoring: {
    createProvider: () =>
      new FakeProvider({
        stepDelayMs: 2,
        ignoreAbort: true,
        timeouts: { interruptMs: 50, disposeMs: 200 },
      }),
    closeWithinMs: 400,
  },
});
