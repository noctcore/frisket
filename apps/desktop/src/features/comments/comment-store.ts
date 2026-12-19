import {
  COMMENT_HIDDEN_CHARACTERS_MESSAGE,
  type CommentElement,
  commentHasHiddenCharacters,
  type ElementComment,
} from '@frisket/contracts';

import type { SidecarClient } from '../../lib/sidecar-client.ts';

export interface ProjectComments {
  /** The first list has answered (or failed). */
  readonly loaded: boolean;
  /** Every comment of the project, open and resolved, oldest first. */
  readonly comments: readonly ElementComment[];
  /** Why the comments could not be read; nothing can be added until they can. */
  readonly loadError: string | null;
  /** Why the last change was refused; the comments stay as they were. */
  readonly error: string | null;
}

export const NO_COMMENTS: ProjectComments = {
  loaded: false,
  comments: [],
  loadError: null,
  error: null,
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The comments of every open project, mirrored from the sidecar, which keeps them in the
 * project's `.frisket/comments.json`. One instance per client, so the proofs and the inspector
 * see the same list. Every change goes to the sidecar first and the list follows its answer, so
 * nothing shows that is not in the file.
 */
export class CommentStore {
  private readonly client: SidecarClient;
  private state: Readonly<Record<string, ProjectComments>> = {};
  private readonly listeners = new Set<() => void>();

  constructor(client: SidecarClient) {
    this.client = client;
  }

  readonly getSnapshot = (): Readonly<Record<string, ProjectComments>> => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  project(projectId: string): ProjectComments {
    return this.state[projectId] ?? NO_COMMENTS;
  }

  async load(projectId: string): Promise<void> {
    try {
      const { comments } = await this.client.request('comments.list', { projectId });
      this.patch(projectId, { loaded: true, comments, loadError: null });
    } catch (error) {
      this.patch(projectId, { loaded: true, loadError: messageOf(error) });
    }
  }

  /** Pins a comment; resolves with it, or null when it was refused (the reason is kept). */
  async add(
    projectId: string,
    element: CommentElement,
    text: string,
  ): Promise<ElementComment | null> {
    if (commentHasHiddenCharacters(text)) {
      this.patch(projectId, { error: COMMENT_HIDDEN_CHARACTERS_MESSAGE });
      return null;
    }
    try {
      const { comment } = await this.client.request('comments.add', { projectId, element, text });
      this.patch(projectId, {
        comments: [...this.project(projectId).comments, comment],
        error: null,
      });
      return comment;
    } catch (error) {
      this.patch(projectId, { error: messageOf(error) });
      return null;
    }
  }

  async resolve(projectId: string, commentId: string, resolved: boolean): Promise<boolean> {
    try {
      const { comment } = await this.client.request('comments.resolve', {
        projectId,
        commentId,
        resolved,
      });
      this.replace(projectId, [comment]);
      return true;
    } catch (error) {
      this.patch(projectId, { error: messageOf(error) });
      return false;
    }
  }

  async remove(projectId: string, commentId: string): Promise<boolean> {
    try {
      await this.client.request('comments.remove', { projectId, commentId });
      this.patch(projectId, {
        comments: this.project(projectId).comments.filter((comment) => comment.id !== commentId),
        error: null,
      });
      return true;
    } catch (error) {
      this.patch(projectId, { error: messageOf(error) });
      return false;
    }
  }

  async markSent(projectId: string, commentIds: readonly string[]): Promise<void> {
    try {
      const { comments } = await this.client.request('comments.markSent', {
        projectId,
        commentIds: [...commentIds],
      });
      this.replace(projectId, comments);
    } catch (error) {
      this.patch(projectId, { error: messageOf(error) });
    }
  }

  /** The last refusal was read; it goes until the next one. */
  dismissError(projectId: string): void {
    if (this.project(projectId).error !== null) this.patch(projectId, { error: null });
  }

  private replace(projectId: string, changed: readonly ElementComment[]): void {
    const byId = new Map(changed.map((comment) => [comment.id, comment]));
    this.patch(projectId, {
      comments: this.project(projectId).comments.map((comment) => byId.get(comment.id) ?? comment),
      error: null,
    });
  }

  private patch(projectId: string, change: Partial<ProjectComments>): void {
    this.state = { ...this.state, [projectId]: { ...this.project(projectId), ...change } };
    for (const listener of [...this.listeners]) listener();
  }
}

const stores = new WeakMap<SidecarClient, CommentStore>();

/** The one comment store of a client. */
export function commentStoreFor(client: SidecarClient): CommentStore {
  let store = stores.get(client);
  if (store === undefined) {
    store = new CommentStore(client);
    stores.set(client, store);
  }
  return store;
}
