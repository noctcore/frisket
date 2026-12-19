import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useOpenedAt, useRecentProjects, useStartProject } from './Home.hooks.ts';
import { PromptBox } from './PromptBox.tsx';
import { RecentProjects } from './RecentProjects.tsx';

/**
 * Home: a centred prompt, then recent projects. A plain flow in one column, with no absolute
 * positions, so the WCAG text-spacing override never makes two things overlap or clip.
 */
export function Home({ client }: { readonly client: SidecarClient }) {
  const { recent, reload } = useRecentProjects(client);
  const project = useStartProject(client);
  const now = useOpenedAt();
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-10 px-1 py-6 sm:pt-[8vh]">
      <header className="flex flex-col items-center gap-1 text-center">
        <h1 tabIndex={-1} className="text-lg font-semibold leading-tight text-ink outline-none">
          Home
        </h1>
        <p className="max-w-prose text-sm text-ink-2">
          Start a project from a prompt, or go back to one you were working on.
        </p>
      </header>
      <PromptBox
        busy={project.busy}
        error={project.startError}
        onStart={(p, t) => void project.start(p, t)}
      />
      <RecentProjects
        recent={recent}
        now={now}
        busy={project.busy}
        onReload={reload}
        onOpenSample={() => void project.openSample()}
        sampleError={project.sampleError}
      />
    </div>
  );
}
