// Fixture package for boundary-probe: re-exports a banned Node builtin so a ban list alone misses it.
export { readFileSync } from 'node:fs';
