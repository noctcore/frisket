/** The text in a template file that is replaced by the project name when the template is written. */
export const PROJECT_NAME_PLACEHOLDER = '__PROJECT_NAME__';

/**
 * How the project name is written into a file: `html` escapes it as HTML text, `js-string`
 * replaces the quoted placeholder `'__PROJECT_NAME__'` with a single quoted string literal.
 */
export type NameEncoding = 'html' | 'js-string';

export interface NameFill {
  readonly file: string;
  readonly encoding: NameEncoding;
}

/**
 * A starter app Frisket copies into a project's `app/` folder. The template's own `package.json`
 * always gets the project's package name; `fill` lists the other files that show the name.
 */
export interface TemplateManifest {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** The Node versions the template's toolchain runs on, as a semver range. */
  readonly nodeVersion: string;
  /** The package manager that installs the app; the template ships its lockfile. */
  readonly packageManager: 'pnpm';
  /** Every file of the template, relative to its folder, with forward slashes. */
  readonly files: readonly string[];
  readonly fill: readonly NameFill[];
}

export const LANDING_TEMPLATE: TemplateManifest = {
  id: 'landing',
  name: 'Landing page',
  description:
    'A one page site: header, hero, features, steps, testimonial, call to action, footer.',
  nodeVersion: '^20.19.0 || >=22.12.0',
  packageManager: 'pnpm',
  files: [
    '.gitignore',
    'frisket/overlay.ts',
    'frisket/plugins.ts',
    'index.html',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'public/favicon.svg',
    'src/App.tsx',
    'src/main.tsx',
    'src/sections/CallToAction.tsx',
    'src/sections/Features.tsx',
    'src/sections/Hero.tsx',
    'src/sections/SiteFooter.tsx',
    'src/sections/SiteHeader.tsx',
    'src/sections/Steps.tsx',
    'src/sections/Testimonial.tsx',
    'src/site.ts',
    'src/styles/index.css',
    'src/styles/tokens.css',
    'tsconfig.json',
    'vite.config.ts',
  ],
  fill: [
    { file: 'index.html', encoding: 'html' },
    { file: 'src/site.ts', encoding: 'js-string' },
  ],
};

export const TEMPLATES: readonly TemplateManifest[] = [LANDING_TEMPLATE];

/** The template with this id, or `null` when there is none. */
export function findTemplate(id: string): TemplateManifest | null {
  return TEMPLATES.find((template) => template.id === id) ?? null;
}
