import { describeProviderConformance } from './conformance.ts';
import { FakeProvider } from './fake-provider.ts';

describeProviderConformance('fake', {
  createProvider: () => new FakeProvider({ stepDelayMs: 2 }),
  prompt: 'hello there',
  longPrompt: 'word '.repeat(500),
  cwd: process.cwd(),
});
