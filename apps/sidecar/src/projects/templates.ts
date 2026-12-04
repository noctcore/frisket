/**
 * The template step of `projects.create`, the shape of `@frisket/templates`: the sidecar passes
 * `{ find: findTemplate, write: writeTemplate }`, and host tests pass a fake.
 */

/** What the host needs to know about a template: its id. The package's manifest has more. */
export interface TemplateRef {
  readonly id: string;
}

export interface WriteTemplateRequest<T extends TemplateRef> {
  readonly template: T;
  /** The absolute path of the new project folder; the template goes into its `app/`. */
  readonly projectRoot: string;
  readonly projectName: string;
  readonly projectId: string;
}

/**
 * The writer never throws: a failure is a result. Its message may name paths, so the host logs it
 * and sends the UI a message of its own.
 */
export type WriteTemplateOutcome =
  | { readonly ok: true; readonly appRoot: string; readonly files: readonly string[] }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      /** Files the writer left in `app/` because removing them was not safe. */
      readonly leftFiles?: readonly string[];
    };

export interface TemplateWriter<T extends TemplateRef = TemplateRef> {
  /** The template with this id, or `null` when this build has none. */
  find(templateId: string): T | null;
  /**
   * `null` when the template's files can be read, or why not (for the log; it may name paths).
   * Create asks before it claims a folder. A writer without it is always ready.
   */
  ready?(template: T): Promise<string | null>;
  write(request: WriteTemplateRequest<T>): Promise<WriteTemplateOutcome>;
}
