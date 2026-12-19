/** The one place the app reads the wall clock, so screens take the time as a value and stay testable. */
export function nowMs(): number {
  return Date.now();
}
