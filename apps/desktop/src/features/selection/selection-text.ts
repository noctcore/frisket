import type { ProofRect } from '@frisket/contracts';

/** A size as the measurement tag shows it, compact: `120×40`. */
export function measurement(rect: ProofRect): string {
  return `${String(Math.round(rect.width))}×${String(Math.round(rect.height))}`;
}

/** A size as a screen reader should say it: `120 by 40 pixels`. */
export function spokenMeasurement(rect: ProofRect): string {
  return `${String(Math.round(rect.width))} by ${String(Math.round(rect.height))} pixels`;
}

const KINDS: Record<string, string> = {
  a: 'Link',
  button: 'Button',
  img: 'Image',
  svg: 'Icon',
  p: 'Paragraph',
  ul: 'List',
  ol: 'List',
  li: 'List item',
  nav: 'Navigation',
  header: 'Header',
  footer: 'Footer',
  main: 'Main',
  section: 'Section',
  article: 'Article',
  aside: 'Aside',
  form: 'Form',
  input: 'Field',
  textarea: 'Field',
  select: 'Field',
  label: 'Label',
  blockquote: 'Quote',
  figure: 'Figure',
  span: 'Text',
  strong: 'Text',
  em: 'Text',
  div: 'Box',
  ...Object.fromEntries(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((tag) => [tag, 'Heading'])),
};

/** A plain word for an element's tag (`a` is a Link), or the tag itself when there is none. */
export function elementKind(tag: string): string {
  return Object.hasOwn(KINDS, tag) ? (KINDS[tag] ?? tag) : tag;
}
