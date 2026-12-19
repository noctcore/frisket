/**
 * The only module that imports the Claude Agent SDK at runtime. Everything else in the provider
 * goes through these re-exports, so an SDK upgrade touches one file. Lint enforces the boundary.
 */
export { query } from '@anthropic-ai/claude-agent-sdk';
export type {
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SpawnedProcess,
} from '@anthropic-ai/claude-agent-sdk';
