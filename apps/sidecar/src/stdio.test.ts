import { PassThrough, Writable } from 'node:stream';

import { SidecarOutboundSchema } from '@frisket/contracts';
import { ProviderRegistry } from '@frisket/providers';
import { FakeProvider } from '@frisket/providers/testing';
import { describe, expect, it } from 'vitest';

import { LineBuffer } from './line-buffer.ts';
import { stubProjects } from './projects/stub-projects.ts';
import { memorySettings } from './settings/memory-settings.ts';
import { createSidecar } from './sidecar.ts';
import { createLineWriter, pumpStdin } from './stdio.ts';

describe('LineBuffer', () => {
  it('joins a line split across chunks, including a split multibyte character', () => {
    const buffer = new LineBuffer();
    const bytes = new TextEncoder().encode('{"a":"żółw"}\n');
    expect(buffer.push(bytes.slice(0, 7)).lines).toEqual([]);
    expect(buffer.push(bytes.slice(7)).lines).toEqual(['{"a":"żółw"}']);
  });

  it('strips CRLF and skips blank lines', () => {
    expect(new LineBuffer().push('one\r\n\n  \ntwo\n').lines).toEqual(['one', 'two']);
  });

  it('drops an oversized line and resynchronises at the next newline', () => {
    const buffer = new LineBuffer(8);
    expect(buffer.push('0123456789abc')).toEqual({ lines: [], dropped: 1 });
    expect(buffer.push('def\nok\n')).toEqual({ lines: ['ok'], dropped: 0 });
  });
});

describe('createLineWriter', () => {
  it('keeps order and waits for drain when the stream is full', async () => {
    const written: string[] = [];
    const stream = new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _encoding, callback) {
        written.push(chunk.toString());
        setImmediate(callback);
      },
    });
    const write = createLineWriter(stream);
    write('a\n');
    write('b\n');
    write('c\n');
    expect(written).toEqual(['a\n']);
    await expect.poll(() => written.join('')).toBe('a\nb\nc\n');
  });

  it('drops lines and reports them once the queue for a stalled reader is full', () => {
    const stalled = new Writable({
      highWaterMark: 1,
      // Never calls back: the reader on the other end has stopped reading.
      write() {
        return undefined;
      },
    });
    const dropped: number[] = [];
    const write = createLineWriter(stalled, {
      maxQueuedChars: 10,
      onDrop: (chars) => dropped.push(chars),
    });
    write('first\n');
    write('12345\n');
    write('678\n');
    write('this line does not fit\n');
    expect(dropped).toEqual([23]);
  });
});

describe('pumpStdin over fake stdio', () => {
  it('answers requests written to stdin on stdout until stdin closes', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const registry = new ProviderRegistry().register(new FakeProvider());
    const sidecar = createSidecar(
      registry,
      {
        write: createLineWriter(stdout),
        log: () => undefined,
      },
      memorySettings(),
      stubProjects(),
    );
    sidecar.ready();
    const done = pumpStdin(stdin, sidecar, () => undefined);
    stdin.write(
      '{"v":1,"kind":"request","id":"a","method":"providers.detect","params":{}}\n{"v":1,"kind":"req',
    );
    stdin.end('uest","id":"b","method":"providers.list","params":{}}\n');
    await done;
    stdout.end();
    const lines = (stdout.read() as Buffer).toString().trim().split('\n');
    const messages = lines.map((line) => SidecarOutboundSchema.parse(JSON.parse(line)));
    const tags = messages.map((message) =>
      message.kind === 'event' ? message.event.type : message.id,
    );
    expect(tags[0]).toBe('sidecar.ready');
    expect(tags.slice(1).sort()).toEqual(['a', 'b']);
  });
});
