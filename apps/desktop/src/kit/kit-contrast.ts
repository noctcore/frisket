import type { ColorToken } from '@frisket/tokens';

/** A foreground token drawn on a background token somewhere on the kit screen. */
export interface ContrastPair {
  readonly fg: ColorToken;
  readonly bg: ColorToken;
  /** `text` needs 4.5:1; `ui` (borders, icons, switch thumbs) needs 3:1 (WCAG 1.4.11). */
  readonly kind: 'text' | 'ui';
  readonly where: string;
}

/**
 * Every token pair the components put text or a meaningful edge on. When a component starts using
 * a new pair, add it here; the test checks both themes.
 */
export const KIT_PAIRS: readonly ContrastPair[] = [
  { fg: 'ink', bg: 'surface', kind: 'text', where: 'panel text, labels, secondary buttons' },
  { fg: 'ink', bg: 'bg', kind: 'text', where: 'pane headings on the dot table' },
  { fg: 'ink', bg: 'surface-2', kind: 'text', where: 'secondary button hover, chip hover' },
  { fg: 'ink', bg: 'surface-3', kind: 'text', where: 'ghost hover, current rail item' },
  { fg: 'ink-2', bg: 'surface', kind: 'text', where: 'descriptions, ghost buttons, chips' },
  { fg: 'ink-2', bg: 'surface-2', kind: 'text', where: 'unselected segments' },
  { fg: 'ink-2', bg: 'surface-3', kind: 'text', where: 'idle rail item on hover' },
  { fg: 'ink-2', bg: 'bg', kind: 'text', where: 'text straight on the dot table' },
  { fg: 'ink-3', bg: 'surface', kind: 'text', where: 'hints, row labels, placeholders' },
  { fg: 'ink-3', bg: 'surface-2', kind: 'text', where: 'disabled field text' },
  { fg: 'accent-ink', bg: 'accent', kind: 'text', where: 'primary button' },
  { fg: 'surface', bg: 'ink', kind: 'text', where: 'current tab, tooltip, skip link' },
  { fg: 'pass', bg: 'pass-soft', kind: 'text', where: 'pass status pill' },
  { fg: 'warn', bg: 'warn-soft', kind: 'text', where: 'warning status pill' },
  { fg: 'fail', bg: 'fail-soft', kind: 'text', where: 'fail status pill' },
  { fg: 'fail', bg: 'surface', kind: 'text', where: 'field error message' },
  { fg: 'pass', bg: 'surface', kind: 'ui', where: 'pass toast icon' },
  { fg: 'warn', bg: 'surface', kind: 'ui', where: 'warning toast icon' },
  { fg: 'ctl', bg: 'surface', kind: 'ui', where: 'field and secondary button borders' },
  { fg: 'ctl', bg: 'surface', kind: 'ui', where: 'switch track edge against the panel' },
  { fg: 'ink-3', bg: 'surface-3', kind: 'ui', where: 'switch thumb when off' },
  { fg: 'surface', bg: 'ink', kind: 'ui', where: 'switch thumb when on' },
  { fg: 'ink', bg: 'surface-3', kind: 'ui', where: 'progress fill on its track' },
  { fg: 'accent', bg: 'surface', kind: 'ui', where: 'focus ring' },
  { fg: 'accent', bg: 'bg', kind: 'ui', where: 'focus ring on the dot table' },
];
