import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useHomeModel } from '../agent/ModelPicker.hooks.ts';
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
  const model = useHomeModel(client);
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-10 px-1 py-6 sm:pt-[8vh]">
      <h1 tabIndex={-1} className="text-center text-sm font-medium text-ink-3 outline-none">
        Home
      </h1>
      <PromptBox
        busy={project.busy}
        error={project.startError}
        modelChoice={model}
        onStart={(p, t, images) => void project.start(p, t, model.model, images)}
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
