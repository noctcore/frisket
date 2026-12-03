/**
 * Writes a template's files into a new project's `app/` folder. The real implementation comes
 * from `@frisket/templates`; the projects host only depends on this interface, so tests use a fake.
 */
export interface TemplateWriter {
  /** True when this build can write the template. */
  has(templateId: string): boolean;
  /** Write the template into `appDir`, which exists and is empty. */
  write(templateId: string, appDir: string): Promise<void>;
}

/** The writer used until the templates package is bundled: it knows no template. */
export const NO_TEMPLATES: TemplateWriter = {
  has: () => false,
  write: (templateId) => Promise.reject(new Error(`no template "${templateId}" in this build`)),
};
