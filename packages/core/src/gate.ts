/** The outcome of one export gate check. `warn` never blocks; `fail` always does. */
export type GateStatus = 'pass' | 'warn' | 'fail';

export interface GateCheckResult {
  readonly checkId: string;
  readonly status: GateStatus;
  readonly message: string;
  /** A short machine-readable pointer at what failed, such as a selector or a token name. */
  readonly target?: string;
}

export interface GateSummary {
  readonly passed: number;
  readonly warned: number;
  readonly failed: number;
  /** True when any check failed: the export is blocked until it passes. */
  readonly blocked: boolean;
}

export function summarizeGate(results: readonly GateCheckResult[]): GateSummary {
  let passed = 0;
  let warned = 0;
  let failed = 0;
  for (const result of results) {
    if (result.status === 'pass') passed += 1;
    else if (result.status === 'warn') warned += 1;
    else failed += 1;
  }
  return { passed, warned, failed, blocked: failed > 0 };
}
