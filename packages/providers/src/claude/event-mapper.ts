import type { FileEditOperation, ProviderErrorCode } from '@frisket/contracts';

import { ProviderError } from '../errors.ts';
import type { TurnEventDraft, TurnOutcome } from '../provider-session.ts';
import type { SDKMessage } from './sdk.ts';

/** Tools whose successful result means a file on disk changed. */
const FILE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Tool output beyond this many characters is cut, so one huge read cannot flood the wire. */
export const MAX_TOOL_RESULT_CHARS = 64_000;

const ASSISTANT_ERRORS: Readonly<Record<string, ProviderErrorCode>> = {
  authentication_failed: 'not-authenticated',
  oauth_org_not_allowed: 'not-authenticated',
  rate_limit: 'rate-limited',
  overloaded: 'rate-limited',
  invalid_request: 'invalid-input',
  model_not_found: 'invalid-input',
};

type Block = Record<string, unknown> & { type?: unknown };

function blocksOf(content: unknown): Block[] {
  return Array.isArray(content)
    ? content.filter((block): block is Block => typeof block === 'object' && block !== null)
    : [];
}

function stringify(content: unknown): string {
  if (typeof content === 'string') return content;
  const text = blocksOf(content)
    .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('');
  return text.length > 0 ? text : JSON.stringify(content ?? null);
}

function truncate(value: string): string {
  if (value.length <= MAX_TOOL_RESULT_CHARS) return value;
  const dropped = value.length - MAX_TOOL_RESULT_CHARS;
  return `${value.slice(0, MAX_TOOL_RESULT_CHARS)}\n[${String(dropped)} characters truncated]`;
}

function fileOperation(toolName: string, toolResult: unknown): FileEditOperation {
  if (toolName !== 'Write') return 'modify';
  const kind = (toolResult as { type?: unknown } | null)?.type;
  if (kind === 'create') return 'create';
  if (kind === 'update') return 'modify';
  return 'unknown';
}

/**
 * Translates the Agent SDK's message stream into Frisket session events. Stateful per turn: it
 * remembers tool calls so a file edit is reported once its result confirms it, and whether text
 * already streamed as deltas so the final assistant message does not repeat it.
 */
export class ClaudeEventMapper {
  private readonly pendingTools = new Map<string, { name: string; input: unknown }>();
  private streamedText = false;
  private assistantError: ProviderErrorCode | null = null;
  private outcome: TurnOutcome | null = null;
  private failure: ProviderError | null = null;
  sdkSessionId: string | null = null;

  map(message: SDKMessage): TurnEventDraft[] {
    if ('session_id' in message && typeof message.session_id === 'string') {
      this.sdkSessionId = message.session_id;
    }
    switch (message.type) {
      case 'stream_event':
        return this.mapStreamEvent(message.event);
      case 'assistant':
        if (message.error !== undefined) {
          this.assistantError = ASSISTANT_ERRORS[message.error] ?? 'provider-failure';
        }
        return this.mapAssistant(message.message.content);
      case 'user':
        return this.mapUser(message.message.content, message.tool_use_result);
      case 'result':
        return this.mapResult(message);
      default:
        return [];
    }
  }

  /** The turn's outcome once a result arrived. Throws the mapped error for a failed turn. */
  finish(): TurnOutcome {
    if (this.failure !== null) throw this.failure;
    if (this.outcome !== null) return this.outcome;
    throw new ProviderError(
      this.assistantError ?? 'provider-failure',
      'the Claude CLI ended the turn without a result',
      { providerId: 'claude' },
    );
  }

  private mapStreamEvent(event: unknown): TurnEventDraft[] {
    const delta = (event as { type?: unknown; delta?: { type?: unknown; text?: unknown } } | null)
      ?.delta;
    const isTextDelta =
      (event as { type?: unknown } | null)?.type === 'content_block_delta' &&
      delta?.type === 'text_delta' &&
      typeof delta.text === 'string';
    if (!isTextDelta) return [];
    this.streamedText = true;
    return [{ type: 'text', text: delta.text as string }];
  }

  private mapAssistant(content: unknown): TurnEventDraft[] {
    const drafts: TurnEventDraft[] = [];
    for (const block of blocksOf(content)) {
      if (block.type === 'text' && typeof block.text === 'string' && !this.streamedText) {
        drafts.push({ type: 'text', text: block.text });
      }
      if (block.type === 'tool_use' && typeof block.id === 'string') {
        const name = typeof block.name === 'string' ? block.name : 'unknown';
        this.pendingTools.set(block.id, { name, input: block.input });
        drafts.push({ type: 'tool-use', toolUseId: block.id, toolName: name, input: block.input });
      }
    }
    this.streamedText = false;
    return drafts;
  }

  private mapUser(content: unknown, toolResult: unknown): TurnEventDraft[] {
    const drafts: TurnEventDraft[] = [];
    for (const block of blocksOf(content)) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
      const isError = block.is_error === true;
      drafts.push({
        type: 'tool-result',
        toolUseId: block.tool_use_id,
        isError,
        content: truncate(stringify(block.content)),
      });
      const tool = this.pendingTools.get(block.tool_use_id);
      this.pendingTools.delete(block.tool_use_id);
      const path = (tool?.input as { file_path?: unknown; notebook_path?: unknown } | undefined)
        ?.file_path;
      if (tool !== undefined && !isError && FILE_TOOLS.has(tool.name) && typeof path === 'string') {
        drafts.push({
          type: 'file-edit',
          toolUseId: block.tool_use_id,
          path,
          operation: fileOperation(tool.name, toolResult),
        });
      }
    }
    return drafts;
  }

  private mapResult(message: Extract<SDKMessage, { type: 'result' }>): TurnEventDraft[] {
    const usage = message.usage;
    const drafts: TurnEventDraft[] = [
      {
        type: 'usage',
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        cacheReadTokens: usage.cache_read_input_tokens,
        cacheWriteTokens: usage.cache_creation_input_tokens,
        costUsd: message.total_cost_usd,
      },
    ];
    if (message.subtype === 'success' && !message.is_error) {
      this.outcome = { reason: 'completed', result: message.result };
    } else if (message.subtype === 'error_max_turns') {
      this.outcome = { reason: 'max-turns' };
    } else {
      const detail = message.subtype === 'success' ? message.result : message.errors.join('; ');
      this.failure = new ProviderError(
        this.assistantError ?? 'provider-failure',
        detail.length > 0 ? detail : message.subtype,
        { providerId: 'claude' },
      );
    }
    return drafts;
  }
}
