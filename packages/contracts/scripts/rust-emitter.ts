/**
 * Turns the JSON Schema that zod produces for the contract registry into Rust serde types.
 *
 * It handles the subset the contracts use: objects, string enums and constants, integers, numbers,
 * booleans, arrays, nullable values, `unknown` (as `serde_json::Value`), `$ref`s between
 * registered schemas, and discriminated unions (as internally tagged enums). Anything else throws,
 * so a contract that the Rust side cannot represent fails the codegen instead of drifting.
 */

export interface JsonSchema {
  $ref?: string;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  minimum?: number;
  additionalProperties?: boolean | JsonSchema;
  description?: string;
}

interface Field {
  name: string;
  jsonName: string;
  ty: string;
  optional: boolean;
  doc?: string;
}

type Item =
  | { kind: 'struct'; name: string; fields: Field[]; doc?: string }
  | { kind: 'enum'; name: string; variants: { name: string; value: string }[]; doc?: string }
  | {
      kind: 'union';
      name: string;
      tag: string;
      variants: { name: string; value: string; ty: string }[];
      doc?: string;
    };

const RUST_KEYWORDS = new Set(['type', 'ref', 'self', 'struct', 'enum', 'match', 'move', 'use']);

export function pascal(value: string): string {
  return value
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function snake(value: string): string {
  const out = value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  return RUST_KEYWORDS.has(out) ? `r#${out}` : out;
}

function constTag(schema: JsonSchema, tag: string): string | undefined {
  const value = schema.properties?.[tag]?.const;
  return typeof value === 'string' ? value : undefined;
}

export class RustEmitter {
  private readonly items: Item[] = [];
  private readonly emitted = new Set<string>();
  /** Registered struct name to the tag field it drops because a union carries that tag. */
  private readonly omittedTags = new Map<string, string>();

  private readonly schemas: Record<string, JsonSchema>;

  constructor(schemas: Record<string, JsonSchema>) {
    this.schemas = schemas;
    this.collectUnionTags();
  }

  /** Tagged unions whose variants are `$ref`s: the referenced structs must not repeat the tag. */
  private collectUnionTags(): void {
    for (const schema of Object.values(this.schemas)) {
      const variants = schema.oneOf;
      if (variants === undefined) continue;
      const resolved = variants.map((variant) => this.resolve(variant));
      const tag = this.findTag(resolved);
      variants.forEach((variant) => {
        if (variant.$ref !== undefined) this.omittedTags.set(variant.$ref, tag);
      });
    }
  }

  private resolve(schema: JsonSchema): JsonSchema {
    if (schema.$ref === undefined) return schema;
    const target = this.schemas[schema.$ref];
    if (target === undefined) throw new Error(`unresolved $ref ${schema.$ref}`);
    return target;
  }

  private findTag(variants: JsonSchema[]): string {
    const first = variants[0];
    if (first?.properties === undefined) throw new Error('a union variant must be an object');
    for (const key of Object.keys(first.properties)) {
      if (variants.every((variant) => constTag(variant, key) !== undefined)) return key;
    }
    throw new Error('a union needs a string constant discriminator shared by every variant');
  }

  emitAll(order: readonly string[]): this {
    for (const name of order) {
      const schema = this.schemas[name];
      if (schema === undefined) throw new Error(`no schema registered as ${name}`);
      this.emitNamed(name, schema);
    }
    return this;
  }

  private emitNamed(name: string, schema: JsonSchema): void {
    if (this.emitted.has(name)) return;
    this.emitted.add(name);
    const doc = schema.description;
    const unionVariants = schema.oneOf ?? schema.anyOf;
    if (unionVariants !== undefined) {
      this.emitUnion(name, unionVariants, doc);
      return;
    }
    if (schema.enum !== undefined) {
      this.items.push({
        kind: 'enum',
        name,
        variants: schema.enum.map((value) => ({
          name: pascal(String(value)),
          value: String(value),
        })),
        ...(doc === undefined ? {} : { doc }),
      });
      return;
    }
    if (schema.type === 'object') {
      this.emitStruct(name, schema, this.omittedTags.get(name));
      return;
    }
    throw new Error(`${name}: only objects, string enums and unions can be named Rust types`);
  }

  private emitUnion(name: string, variants: JsonSchema[], doc?: string): void {
    const resolved = variants.map((variant) => this.resolve(variant));
    const tag = this.findTag(resolved);
    const out: { name: string; value: string; ty: string }[] = [];
    variants.forEach((variant, index) => {
      const value = constTag(resolved[index] ?? {}, tag) ?? '';
      const variantName = pascal(value);
      let ty: string;
      if (variant.$ref === undefined) {
        ty = `${name}${variantName}`;
        this.emitted.add(ty);
        this.emitStruct(ty, variant, tag);
      } else {
        ty = variant.$ref;
      }
      out.push({ name: variantName, value, ty });
    });
    this.items.push({
      kind: 'union',
      name,
      tag,
      variants: out,
      ...(doc === undefined ? {} : { doc }),
    });
  }

  private emitStruct(name: string, schema: JsonSchema, omitTag?: string): void {
    const required = new Set(schema.required ?? []);
    const fields: Field[] = [];
    for (const [jsonName, prop] of Object.entries(schema.properties ?? {})) {
      if (jsonName === omitTag) continue;
      const optional = !required.has(jsonName);
      fields.push({
        name: snake(jsonName),
        jsonName,
        ty: this.typeOf(prop, `${name}${pascal(jsonName)}`),
        optional,
        ...(prop.description === undefined ? {} : { doc: prop.description }),
      });
    }
    const doc = schema.description;
    this.items.push({ kind: 'struct', name, fields, ...(doc === undefined ? {} : { doc }) });
  }

  private typeOf(schema: JsonSchema, contextName: string): string {
    if (schema.$ref !== undefined) return schema.$ref;
    if (Array.isArray(schema.type)) {
      const [single, ...rest] = schema.type.filter((type) => type !== 'null');
      if (single === undefined || rest.length > 0 || !schema.type.includes('null')) {
        throw new Error(`${contextName}: only "T or null" type lists are supported`);
      }
      return `Option<${this.typeOf({ ...schema, type: single }, contextName)}>`;
    }
    if (schema.anyOf !== undefined) {
      const nonNull = schema.anyOf.filter((option) => option.type !== 'null');
      if (nonNull.length === 1 && nonNull.length < schema.anyOf.length && nonNull[0]) {
        return `Option<${this.typeOf(nonNull[0], contextName)}>`;
      }
      throw new Error(`${contextName}: anyOf is only supported for nullable values`);
    }
    if (schema.oneOf !== undefined) {
      this.emitNamed(contextName, schema);
      return contextName;
    }
    if (typeof schema.const === 'string') {
      this.emitted.add(contextName);
      this.items.push({
        kind: 'enum',
        name: contextName,
        variants: [{ name: pascal(schema.const), value: schema.const }],
      });
      return contextName;
    }
    if (schema.enum !== undefined) {
      this.emitNamed(contextName, schema);
      return contextName;
    }
    switch (schema.type) {
      case undefined:
        return 'serde_json::Value';
      case 'string':
        return 'String';
      case 'boolean':
        return 'bool';
      case 'number':
        return Number.isInteger(schema.const) ? 'u32' : 'f64';
      case 'integer':
        return (schema.minimum ?? -1) >= 0 ? 'u64' : 'i64';
      case 'array':
        if (schema.items === undefined) throw new Error(`${contextName}: array without items`);
        return `Vec<${this.typeOf(schema.items, `${contextName}Item`)}>`;
      case 'object':
        if (typeof schema.additionalProperties === 'object') {
          return `std::collections::BTreeMap<String, ${this.typeOf(schema.additionalProperties, `${contextName}Value`)}>`;
        }
        this.emitNamed(contextName, schema);
        return contextName;
      default:
        throw new Error(`${contextName}: unsupported JSON Schema type ${schema.type}`);
    }
  }

  render(header: string): string {
    const lines: string[] = [header, ''];
    for (const item of this.items) {
      lines.push(...renderItem(item), '');
    }
    return `${lines.join('\n').trimEnd()}\n`;
  }
}

function docLines(doc: string | undefined, indent: string): string[] {
  if (doc === undefined) return [];
  return doc.split('\n').map((line) => `${indent}/// ${line}`.trimEnd());
}

const DERIVE = '#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]';

function renderItem(item: Item): string[] {
  const out = docLines(item.doc, '');
  switch (item.kind) {
    case 'struct': {
      out.push(DERIVE, '#[serde(rename_all = "camelCase")]');
      if (item.fields.length === 0) {
        out.push(`pub struct ${item.name} {}`);
        return out;
      }
      out.push(`pub struct ${item.name} {`);
      for (const field of item.fields) {
        out.push(...docLines(field.doc, '    '));
        if (field.optional) {
          out.push('    #[serde(default, skip_serializing_if = "Option::is_none")]');
          out.push(`    pub ${field.name}: Option<${field.ty}>,`);
        } else {
          out.push(`    pub ${field.name}: ${field.ty},`);
        }
      }
      out.push('}');
      return out;
    }
    case 'enum': {
      out.push('#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]');
      out.push(`pub enum ${item.name} {`);
      for (const variant of item.variants) {
        out.push(`    #[serde(rename = "${variant.value}")]`, `    ${variant.name},`);
      }
      out.push('}');
      return out;
    }
    case 'union': {
      out.push(DERIVE, `#[serde(tag = "${item.tag}")]`, `pub enum ${item.name} {`);
      for (const variant of item.variants) {
        out.push(
          `    #[serde(rename = "${variant.value}")]`,
          `    ${variant.name}(${variant.ty}),`,
        );
      }
      out.push('}');
      return out;
    }
  }
}
