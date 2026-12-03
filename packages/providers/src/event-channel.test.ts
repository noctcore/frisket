import { describe, expect, it } from 'vitest';

import { EventChannel, EventChannelOverflowError } from './event-channel.ts';

describe('EventChannel', () => {
  it('serves concurrent next() calls in order without losing a waiter', async () => {
    const channel = new EventChannel<number>();
    const iterator = channel[Symbol.asyncIterator]();
    const first = iterator.next();
    const second = iterator.next();
    channel.push(1);
    channel.push(2);
    await expect(first).resolves.toEqual({ done: false, value: 1 });
    await expect(second).resolves.toEqual({ done: false, value: 2 });
  });

  it('finishes every waiting next() when the channel closes', async () => {
    const channel = new EventChannel<number>();
    const iterator = channel[Symbol.asyncIterator]();
    const pending = [iterator.next(), iterator.next()];
    channel.close();
    await expect(Promise.all(pending)).resolves.toEqual([
      { done: true, value: undefined },
      { done: true, value: undefined },
    ]);
  });

  it('fails a consumer that falls too far behind instead of buffering without bound', async () => {
    const channel = new EventChannel<number>({ maxBuffered: 3 });
    const iterator = channel[Symbol.asyncIterator]();
    for (let value = 1; value <= 5; value += 1) channel.push(value);
    await expect(iterator.next()).resolves.toEqual({ done: false, value: 1 });
    await expect(iterator.next()).resolves.toEqual({ done: false, value: 2 });
    await expect(iterator.next()).resolves.toEqual({ done: false, value: 3 });
    await expect(iterator.next()).rejects.toBeInstanceOf(EventChannelOverflowError);
  });
});
