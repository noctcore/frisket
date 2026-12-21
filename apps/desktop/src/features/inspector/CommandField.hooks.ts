import { useCallback, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useAgentChat } from '../agent/AgentPanel.hooks.ts';
import type { CaptureOutcome } from '../selection/selection.hooks.ts';
import type { Selection } from '../selection/selection-store.ts';
import { elementKind } from '../selection/selection-text.ts';
import { useProposals } from '../proposals/Proposals.hooks.ts';
import { proposalStoreFor } from '../proposals/proposal-store.ts';
import { commandRequest } from './command-request.ts';

/** Why the command field cannot send now, in the words it shows. */
export const COMMAND_BLOCKED = {
  noSelection: 'This needs a selected element. Turn on Select, then click one in a proof.',
  opening: 'The project folder is still opening.',
  proposal: 'A proposal is waiting. Apply or discard it before the next request.',
  running: 'The agent is working on a request. You can send this when it is done.',
} as const;

/** Where a command is: being typed, its crop being taken, or on its way to the agent. */
export type CommandPhase = 'idle' | 'capturing' | 'sending';

export interface SelectionCommand {
  /** An element is selected; without one the field is disabled. */
  readonly selected: boolean;
  /** What the field calls the selected element ("this link", "HeroCta"), or null. */
  readonly target: string | null;
  readonly draft: string;
  setDraft: (text: string) => void;
  readonly phase: CommandPhase;
  /** Why nothing can be sent now, or null when it can. */
  readonly blocked: string | null;
  /** Why the last command was not sent, until the next one. */
  readonly error: string | null;
  submit: () => void;
}

/**
 * The inspector's command field: a request about the selected element, sent to the project's
 * agent conversation (the one the agent panel shows). On send it asks the proof for the
 * element's detail and crop, builds the request and sends it; the draft stays when it is refused.
 */
export function useSelectionCommand(
  client: SidecarClient,
  cwd: string | null,
  projectId: string,
  selection: Selection | null,
  capture: (selection: Selection) => Promise<CaptureOutcome>,
): SelectionCommand {
  const chat = useAgentChat(client, cwd, projectId, false);
  // The project's waiting proposal, shared with the proposal panel: it clears on Apply and
  // Discard there and follows every turn through `proposals.changed`.
  const waiting = useProposals(client, projectId).proposal !== null;
  const [draft, setDraft] = useState('');
  const [phase, setPhase] = useState<CommandPhase>('idle');
  const [failed, setFailed] = useState(false);

  const blocked =
    selection === null
      ? COMMAND_BLOCKED.noSelection
      : cwd === null
        ? COMMAND_BLOCKED.opening
        : waiting
          ? COMMAND_BLOCKED.proposal
          : chat.running
            ? COMMAND_BLOCKED.running
            : null;
  const busy = phase !== 'idle' || chat.sending;

  const { send } = chat;
  const submit = useCallback(() => {
    const text = draft.trim();
    if (text.length === 0 || selection === null || blocked !== null || busy) return;
    setFailed(false);
    setPhase('capturing');
    void capture(selection)
      .then((outcome) => {
        setPhase('sending');
        return send(text, commandRequest(selection, outcome));
      })
      .then((accepted) => {
        if (accepted) setDraft('');
        else {
          setFailed(true);
          // A refusal may be a proposal that appeared since the last look.
          void proposalStoreFor(client).load(projectId);
        }
      })
      .finally(() => {
        setPhase('idle');
      });
  }, [blocked, busy, capture, client, draft, projectId, selection, send]);

  return {
    selected: selection !== null,
    target: selection === null ? null : targetName(selection),
    draft,
    setDraft,
    phase: phase === 'idle' && chat.sending ? 'sending' : phase,
    blocked,
    error: failed ? (chat.error ?? 'The request was not sent.') : null,
    submit,
  };
}

/** The selected element in the field's label: its component, or "this" and its kind. */
function targetName(selection: Selection): string {
  return selection.component ?? `this ${elementKind(selection.tag).toLowerCase()}`;
}

/**
 * Says the reason sending waits again when Enter is pressed anyway: `again()` puts the reason in
 * the live region under a new key, so a screen reader reads it even when the text is the same.
 */
export function useBlockedNudge(blocked: string | null): {
  readonly key: number;
  readonly text: string;
  readonly again: () => void;
} {
  const [nudge, setNudge] = useState<{ reason: string | null; key: number }>({
    reason: null,
    key: 0,
  });
  const again = useCallback(() => {
    if (blocked !== null) setNudge((last) => ({ reason: blocked, key: last.key + 1 }));
  }, [blocked]);
  return {
    key: nudge.key,
    text: blocked !== null && nudge.reason === blocked ? blocked : '',
    again,
  };
}
