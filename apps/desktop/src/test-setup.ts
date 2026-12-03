import { afterEach } from 'vitest';

// Testing Library unmounts after each test only when it can find a global afterEach; vitest runs
// without globals, so the DOM tests unmount here.
afterEach(async () => {
  if (typeof document === 'undefined') return;
  const { cleanup } = await import('@testing-library/react');
  cleanup();
});
