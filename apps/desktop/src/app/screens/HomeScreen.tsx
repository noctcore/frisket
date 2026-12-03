import { useNavigate } from '@tanstack/react-router';
import { FolderOpen } from 'lucide-react';

import { Button, Panel } from '../../components/index.ts';
import { ScreenTitle } from './ScreenTitle.tsx';

/** The id the placeholder sample project opens under until real projects are listed. */
export const SAMPLE_PROJECT_ID = 'sample';

/** Home: the start prompt and recent projects arrive here. For now, a way into a project. */
export function HomeScreen() {
  const navigate = useNavigate();
  return (
    <Panel>
      <div className="flex flex-col gap-5">
        <ScreenTitle title="Home">
          The start prompt and your recent projects will live here. Open the sample project to walk
          through every stage.
        </ScreenTitle>
        <div>
          <Button
            variant="primary"
            icon={<FolderOpen />}
            onClick={() => {
              void navigate({
                to: '/projects/$projectId',
                params: { projectId: SAMPLE_PROJECT_ID },
              });
            }}
          >
            Open the sample project
          </Button>
        </div>
      </div>
    </Panel>
  );
}
