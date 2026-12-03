import { Panel } from '../../components/index.ts';
import { ScreenTitle } from './ScreenTitle.tsx';

/** Onboarding: five short setup steps. The real flow replaces this placeholder. */
export function OnboardingScreen() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 pt-10">
      <Panel>
        <ScreenTitle title="Make Frisket yours">
          Pick a projects folder, your default skills and how strict the standards bar is. Every
          choice can be changed later in Settings.
        </ScreenTitle>
      </Panel>
    </div>
  );
}
