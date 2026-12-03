/** WCAG conformance level the palette and type checks hold to. */
export type WcagLevel = 'AA' | 'AAA';

/** The standards a project is checked against. All values are thresholds, never measurements. */
export interface StandardsSettings {
  readonly wcagLevel: WcagLevel;
  /** Minimum APCA lightness contrast (absolute Lc) for body text. */
  readonly apcaBodyMinLc: number;
  /** Minimum APCA lightness contrast (absolute Lc) for large or bold text. */
  readonly apcaLargeMinLc: number;
  /** Minimum touch target edge, in CSS pixels. */
  readonly minTouchTargetPx: number;
}

export const DEFAULT_STANDARDS: StandardsSettings = {
  wcagLevel: 'AA',
  apcaBodyMinLc: 75,
  apcaLargeMinLc: 60,
  minTouchTargetPx: 24,
};

/** The WCAG 2 contrast ratio a level requires for normal size text. */
export function wcagMinContrast(level: WcagLevel): number {
  return level === 'AAA' ? 7 : 4.5;
}
