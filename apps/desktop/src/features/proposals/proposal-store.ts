import type { Proposal, ProposalsChangedEvent, ProposalView } from '@frisket/contracts';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { SidecarRequestError } from '../../lib/transport.ts';

/** What the panel is doing with the proposal right now. */
export type ProposalAction = 'apply' | 'discard' | 'compare';

/**
 * A line the proposal actions write into the chat. `prompt` is the prompt of the turn the
 * proposal came from, so the chat places the line after that turn.
 */
export interface ProposalNote {
  readonly id: number;
  readonly prompt: string | null;
  readonly text: string;
  readonly tone: 'done' | 'failed';
}

export interface ProjectProposals {
  /** The first list has answered (or failed). */
  readonly loaded: boolean;
  /** Why the proposals could not be listed. */
  readonly loadError: string | null;
  /** The proposal waiting in the project; at most one waits. */
  readonly proposal: Proposal | null;
  /** The action on its way; the buttons show it at once, before the sidecar answers. */
  readonly action: ProposalAction | null;
  /** The view a Compare on its way switches to, shown before the sidecar answers. */
  readonly showing: ProposalView | null;
  /** Why the last action failed; the proposal stays as it was. */
  readonly error: string | null;
  /**
   * Discard was refused because files changed after the turn. The person decides whether to
   * write the pre-turn files over those edits; nothing is overwritten until they say so.
   */
  readonly overwrite: { readonly proposalId: string; readonly message: string } | null;
  readonly notes: readonly ProposalNote[];
  /** Something asked the panel to take focus (the rail, the chat); the panel clears it. */
  readonly wantsFocus: boolean;
}

export const NO_PROPOSALS: ProjectProposals = {
  loaded: false,
  loadError: null,
  proposal: null,
  action: null,
  showing: null,
  error: null,
  overwrite: null,
  notes: [],
  wantsFocus: false,
};

/** The notes kept per project; older ones drop off the chat. */
const NOTES_KEPT = 50;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The short commit id people see in git tools. */
export const shortCommit = (commit: string): string => commit.slice(0, 7);

const isConflict = (error: unknown): boolean =>
  error instanceof SidecarRequestError && error.projectCode === 'proposal-conflict';

/** The proposal is no longer waiting: applied directly, or settled in another window. */
const isGone = (error: unknown): boolean =>
  error instanceof SidecarRequestError && error.projectCode === 'unknown-proposal';

/**
 * The proposals of every open project, shared by the proposal panel, the chat and the rail
 * through one instance per client. The sidecar owns the proposals; this mirrors `proposals.list`,
 * runs Apply, Compare and Discard with their in-flight state, and keeps the notes the chat shows.
 * Framework free, so it is testable without a DOM; `useProposals` adapts it to React.
 */
export class ProposalStore {
  private readonly client: SidecarClient;
  private state: Readonly<Record<string, ProjectProposals>> = {};
  private readonly listeners = new Set<() => void>();
  private nextNote = 1;
  /** Bumped per project by every action, so a slower list never overwrites an action's result. */
  private readonly revisions = new Map<string, number>();
  /** Listening for pushed events, for the client's lifetime once a project loaded. */
  private listening = false;

  constructor(client: SidecarClient) {
    this.client = client;
  }

  readonly getSnapshot = (): Readonly<Record<string, ProjectProposals>> => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  project(projectId: string): ProjectProposals {
    return this.state[projectId] ?? NO_PROPOSALS;
  }

  /**
   * Ask the sidecar which proposal waits in the project. The first load starts listening for
   * `proposals.changed`, which keeps every loaded project current from then on.
   */
  async load(projectId: string): Promise<void> {
    if (!this.listening) {
      this.listening = true;
      this.client.subscribe((message) => {
        if (message.kind === 'event' && message.event.type === 'proposals.changed') {
          this.changed(message.event);
        }
      });
    }
    const revision = this.revision(projectId);
    try {
      const { proposals } = await this.client.request('proposals.list', { projectId });
      if (this.revision(projectId) !== revision) return;
      const proposal = proposals[0] ?? null;
      // An overwrite question belongs to one proposal; it goes when that proposal does.
      const { overwrite } = this.project(projectId);
      const kept = overwrite !== null && overwrite.proposalId === proposal?.id ? overwrite : null;
      this.patch(projectId, { loaded: true, loadError: null, proposal, overwrite: kept });
    } catch (error) {
      if (this.revision(projectId) !== revision) return;
      this.patch(projectId, { loaded: true, loadError: messageOf(error) });
    }
  }

  /** Commit the proposal. A refusal keeps it waiting and says why, in the panel and the chat. */
  async apply(projectId: string): Promise<void> {
    const proposal = this.ready(projectId);
    if (proposal === null) return;
    this.begin(projectId, 'apply');
    const lastNote = this.lastNoteId(projectId);
    try {
      const { commit } = await this.client.request('proposals.apply', {
        projectId,
        proposalId: proposal.id,
      });
      this.finish(
        projectId,
        { proposal: null },
        proposal,
        `Applied as commit ${shortCommit(commit)}.`,
      );
    } catch (error) {
      if (isGone(error)) {
        await this.settledElsewhere(projectId, proposal, lastNote);
        return;
      }
      this.failed(projectId, proposal, 'Apply', error);
    }
  }

  /**
   * Put the pre-turn files back. Without `overwrite` a refusal over later edits becomes a
   * question for the person (`overwrite` in the state) instead of an error.
   */
  async discard(projectId: string, overwrite = false): Promise<void> {
    const proposal = this.ready(projectId);
    if (proposal === null) return;
    // Writing over later edits needs the answer to this proposal's own question.
    if (overwrite && this.project(projectId).overwrite?.proposalId !== proposal.id) {
      this.patch(projectId, { overwrite: null });
      return;
    }
    this.begin(projectId, 'discard');
    try {
      await this.client.request('proposals.discard', {
        projectId,
        proposalId: proposal.id,
        ...(overwrite ? { overwrite: true } : {}),
      });
      this.finish(
        projectId,
        { proposal: null },
        proposal,
        overwrite
          ? 'Discarded. The files are back to how they were before the request, over the later edits.'
          : 'Discarded. The files are back to how they were before the request.',
      );
    } catch (error) {
      if (!overwrite && isConflict(error)) {
        this.bump(projectId);
        this.patch(projectId, {
          action: null,
          overwrite: { proposalId: proposal.id, message: messageOf(error) },
        });
        return;
      }
      this.failed(projectId, proposal, 'Discard', error);
    }
  }

  /** Keep the proposal after Discard asked about overwriting later edits. */
  keepEdits(projectId: string): void {
    this.patch(projectId, { overwrite: null });
  }

  /** Show the pre-turn or the proposed files in the project, so the proofs show them. */
  async compare(projectId: string, show: ProposalView): Promise<void> {
    const proposal = this.ready(projectId);
    if (proposal === null) return;
    this.begin(projectId, 'compare');
    this.patch(projectId, { showing: show });
    try {
      const result = await this.client.request('proposals.compare', {
        projectId,
        proposalId: proposal.id,
        show,
      });
      this.finish(
        projectId,
        { proposal: result.proposal },
        proposal,
        show === 'pre-turn'
          ? 'Comparing: the proofs show the project before the change.'
          : 'The proofs show the proposed change again.',
      );
    } catch (error) {
      this.failed(projectId, proposal, 'Compare', error);
    }
  }

  /** Ask the proposal panel to take focus, for the rail item and the chat's Review button. */
  requestFocus(projectId: string): void {
    this.patch(projectId, { wantsFocus: true });
  }

  /** The panel took focus. */
  focusTaken(projectId: string): void {
    if (this.project(projectId).wantsFocus) this.patch(projectId, { wantsFocus: false });
  }

  /** A turn ended in the project: list again, and note what Apply directly did. */
  private changed(event: ProposalsChangedEvent): void {
    const { projectId, prompt, appliedCommit, applyError } = event;
    if (appliedCommit !== undefined) {
      this.note(projectId, prompt, `Applied directly as commit ${shortCommit(appliedCommit)}.`);
    } else if (applyError !== undefined) {
      this.note(
        projectId,
        prompt,
        `Apply directly failed, so the change waits as a proposal: ${applyError}`,
        'failed',
      );
    }
    void this.load(projectId);
  }

  /** The proposal an action can work on: one waits and no other action is on its way. */
  private ready(projectId: string): Proposal | null {
    const current = this.project(projectId);
    return current.action === null ? current.proposal : null;
  }

  private begin(projectId: string, action: ProposalAction): void {
    this.bump(projectId);
    this.patch(projectId, { action, error: null, overwrite: null });
  }

  private finish(
    projectId: string,
    change: Partial<ProjectProposals>,
    proposal: Proposal,
    text: string,
    tone: ProposalNote['tone'] = 'done',
  ): void {
    this.bump(projectId);
    this.patch(projectId, { action: null, showing: null, ...change });
    this.note(projectId, proposal.prompt, text, tone);
  }

  /**
   * Apply found the proposal no longer waiting, most often because Apply directly committed it
   * first and its event notes the commit: no failure to report, only the list to refresh. When
   * nothing says what became of it, a neutral note does.
   */
  private async settledElsewhere(
    projectId: string,
    proposal: Proposal,
    lastNote: number | null,
  ): Promise<void> {
    this.bump(projectId);
    this.patch(projectId, { action: null, showing: null, proposal: null });
    await this.load(projectId);
    const current = this.project(projectId);
    const explained = current.notes.some(
      (note) =>
        (lastNote === null || note.id > lastNote) && note.text.startsWith('Applied directly'),
    );
    if (current.proposal === null && !explained) {
      this.note(
        projectId,
        proposal.prompt,
        'This proposal was no longer waiting; nothing was applied.',
      );
    }
  }

  private lastNoteId(projectId: string): number | null {
    return this.project(projectId).notes.at(-1)?.id ?? null;
  }

  /**
   * An action failed: say why, then list again, so a change the sidecar made before the failure
   * (a Compare cut short, a proposal settled elsewhere) shows instead of the stale copy.
   */
  private failed(projectId: string, proposal: Proposal, action: string, error: unknown): void {
    const reason = messageOf(error);
    this.finish(projectId, { error: reason }, proposal, `${action} failed: ${reason}`, 'failed');
    void this.load(projectId);
  }

  private note(
    projectId: string,
    prompt: string | null,
    text: string,
    tone: ProposalNote['tone'] = 'done',
  ): void {
    const note: ProposalNote = { id: this.nextNote, prompt, text, tone };
    this.nextNote += 1;
    this.patch(projectId, { notes: [...this.project(projectId).notes, note].slice(-NOTES_KEPT) });
  }

  private revision(projectId: string): number {
    return this.revisions.get(projectId) ?? 0;
  }

  private bump(projectId: string): void {
    this.revisions.set(projectId, this.revision(projectId) + 1);
  }

  private patch(projectId: string, change: Partial<ProjectProposals>): void {
    this.state = { ...this.state, [projectId]: { ...this.project(projectId), ...change } };
    for (const listener of this.listeners) listener();
  }
}

const stores = new WeakMap<SidecarClient, ProposalStore>();

/** The one proposal store for `client`. */
export function proposalStoreFor(client: SidecarClient): ProposalStore {
  let store = stores.get(client);
  if (store === undefined) {
    store = new ProposalStore(client);
    stores.set(client, store);
  }
  return store;
}
