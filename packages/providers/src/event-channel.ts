/** Thrown to an iterator whose consumer fell more than `maxBuffered` values behind. */
export class EventChannelOverflowError extends Error {
  readonly maxBuffered: number;

  constructor(maxBuffered: number) {
    super(`event consumer fell more than ${String(maxBuffered)} events behind`);
    this.name = 'EventChannelOverflowError';
    this.maxBuffered = maxBuffered;
  }
}

export interface EventChannelOptions {
  /** Values one iterator may hold before it fails. Default 10,000. */
  readonly maxBuffered?: number;
  /** Receives what a listener threw. Listeners never affect the producer or each other. */
  readonly onListenerError?: (error: unknown) => void;
}

const DEFAULT_MAX_BUFFERED = 10_000;

/**
 * A small push-to-pull bridge: producers `push` values, any number of consumers either subscribe
 * with a listener or iterate with `for await`. Iterators only see values pushed after they start,
 * buffer up to `maxBuffered` values while the consumer is busy (then fail with
 * {@link EventChannelOverflowError} rather than grow without bound), and finish when the channel
 * closes. Concurrent `next()` calls are served in order.
 */
export class EventChannel<T> {
  private readonly listeners = new Set<(value: T) => void>();
  private readonly closers = new Set<() => void>();
  private readonly maxBuffered: number;
  private readonly onListenerError: (error: unknown) => void;
  private closed = false;

  constructor(options: EventChannelOptions = {}) {
    this.maxBuffered = options.maxBuffered ?? DEFAULT_MAX_BUFFERED;
    this.onListenerError = options.onListenerError ?? (() => undefined);
  }
  get isClosed(): boolean {
    return this.closed;
  }

  push(value: T): void {
    if (this.closed) return;
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (error) {
        this.onListenerError(error);
      }
    }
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
    const waiters: ((result: IteratorResult<T>) => void)[] = [];
    let done = this.closed;
    let overflow: EventChannelOverflowError | null = null;
    const unsubscribe = this.subscribe((value) => {
      const waiter = waiters.shift();
      if (waiter !== undefined) {
        waiter({ done: false, value });
        return;
      }
      if (buffer.length >= this.maxBuffered) {
        overflow = new EventChannelOverflowError(this.maxBuffered);
        unsubscribe();
        return;
      }
      buffer.push(value);
    });
    const finish = (): IteratorReturnResult<undefined> => {
      unsubscribe();
      this.closers.delete(onClose);
      return { done: true, value: undefined };
    };
    const onClose = (): void => {
      done = true;
      for (const waiter of waiters.splice(0)) waiter(finish());
    };
    this.closers.add(onClose);
    return {
      next: (): Promise<IteratorResult<T>> => {
        if (buffer.length > 0) return Promise.resolve({ done: false, value: buffer.shift() as T });
        if (overflow !== null) {
          finish();
          return Promise.reject(overflow);
        }
        if (done) return Promise.resolve(finish());
        return new Promise((resolve) => {
          waiters.push(resolve);
        });
      },
      return: () => Promise.resolve(finish()),
    };
  }
}
