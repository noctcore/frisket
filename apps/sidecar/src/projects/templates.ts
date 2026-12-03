/**
 * The template step of `projects.create`, shaped like `@frisket/templates` (`findTemplate` and
 * `writeTemplate`) so the real package plugs in as `{ find: findTemplate, write: writeTemplate }`
 * once it is bundled. Until then the sidecar uses `NO_TEMPLATES` and tests use a fake.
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
  write(request: WriteTemplateRequest<T>): Promise<WriteTemplateOutcome>;
}

/** The writer used until the templates package is bundled: it knows no template. */
export const NO_TEMPLATES: TemplateWriter = {
  find: () => null,
  write: ({ template }) =>
    Promise.resolve({
      ok: false,
      code: 'template-invalid',
      message: `no template "${template.id}" in this build`,
    }),
};
