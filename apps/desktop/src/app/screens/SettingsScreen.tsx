import { Panel } from '../../components/index.ts';
import { ScreenTitle } from './ScreenTitle.tsx';

/** Settings: the agent section first, then the rest. The real screen replaces this placeholder. */
export function SettingsScreen() {
  return (
    <Panel>
      <ScreenTitle title="Settings">
        The agent, your standards bar, previews and appearance will be set here. Changes save as you
        make them.
      </ScreenTitle>
    </Panel>
  );
}
