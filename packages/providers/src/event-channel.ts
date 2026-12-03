/**
 * A small push-to-pull bridge: producers `push` values, any number of consumers either subscribe
 * with a listener or iterate with `for await`. Iterators only see values pushed after they start,
 * buffer while the consumer is busy, and finish when the channel closes.
 */
export class EventChannel<T> {
  private readonly listeners = new Set<(value: T) => void>();
  private readonly closers = new Set<() => void>();
  private closed = false;

  get isClosed(): boolean {
    return this.closed;
  }

  push(value: T): void {
    if (this.closed) return;
    for (const listener of this.listeners) listener(value);
  }

  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    for (const closer of this.closers) closer();
    this.closers.clear();
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    const buffer: T[] = [];
    let wake: (() => void) | null = null;
    let done = this.closed;
    const notify = (): void => {
      const resolve = wake;
      wake = null;
      resolve?.();
    };
    const unsubscribe = this.subscribe((value) => {
      buffer.push(value);
      notify();
    });
    const onClose = (): void => {
      done = true;
      notify();
    };
    this.closers.add(onClose);
    const finish = (): IteratorReturnResult<undefined> => {
      unsubscribe();
      this.closers.delete(onClose);
      return { done: true, value: undefined };
    };
    return {
      next: async (): Promise<IteratorResult<T>> => {
        for (;;) {
          const value = buffer.shift();
          if (value !== undefined) return { done: false, value };
          if (done) return finish();
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      },
      return: () => Promise.resolve(finish()),
    };
  }
}
