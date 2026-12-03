/**
 * The product identity. This is the one place the display name and slug live in code, so a rename
 * touches this constant plus the package names (and the Tauri config, which cannot import it).
 */
export const PRODUCT = {
  name: 'Frisket',
  slug: 'frisket',
  identifier: 'dev.noctcore.frisket',
} as const;

export type Product = typeof PRODUCT;
