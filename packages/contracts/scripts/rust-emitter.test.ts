import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { type JsonSchema, pascal, RustEmitter } from './rust-emitter.ts';

function emit(entries: [string, z.ZodType][]): string {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of entries) registry.add(schema, { id });
  const { schemas } = z.toJSONSchema(registry, { uri: (id) => id });
  return new RustEmitter(schemas as Record<string, JsonSchema>)
    .emitAll(entries.map(([id]) => id))
    .render('// header');
}

describe('RustEmitter', () => {
  it('emits optional fields as skipped Options and camelCase renames', () => {
    const out = emit([['Thing', z.object({ fileName: z.string(), size: z.number().optional() })]]);
    expect(out).toContain('#[serde(rename_all = "camelCase")]');
    expect(out).toContain('    pub file_name: String,');
    expect(out).toContain('    pub size: Option<f64>,');
    expect(out).toContain('#[serde(default, skip_serializing_if = "Option::is_none")]');
  });

  it('emits a discriminated union as an internally tagged enum without repeating the tag', () => {
    const out = emit([
      [
        'Shape',
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('circle'), radius: z.number() }),
          z.object({ kind: z.literal('unit-square') }),
        ]),
      ],
    ]);
    expect(out).toContain('#[serde(tag = "kind")]');
    expect(out).toContain('    Circle(ShapeCircle),');
    expect(out).toContain('    UnitSquare(ShapeUnitSquare),');
    expect(out).not.toContain('pub kind');
  });

  it('maps non-negative integers to u64, nullable values to Option and unknown to Value', () => {
    const out = emit([
      [
        'Row',
        z.object({
          count: z.number().int().min(0),
          delta: z.number().int(),
          parent: z.string().nullable(),
          raw: z.unknown(),
        }),
      ],
    ]);
    expect(out).toContain('pub count: u64,');
    expect(out).toContain('pub delta: i64,');
    expect(out).toContain('pub parent: Option<String>,');
    expect(out).toContain('pub raw: serde_json::Value,');
  });

  it('refuses a union that has no shared string discriminator', () => {
    expect(() =>
      emit([['Loose', z.union([z.object({ a: z.string() }), z.object({ b: z.string() })])]]),
    ).toThrow(/discriminator/);
  });

  it('builds Rust identifiers from wire values', () => {
    expect(pascal('session.event')).toBe('SessionEvent');
    expect(pascal('max-turns')).toBe('MaxTurns');
  });
});
