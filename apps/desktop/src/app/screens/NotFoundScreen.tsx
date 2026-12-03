import { useNavigate } from '@tanstack/react-router';
import { House } from 'lucide-react';

import { Button, Panel } from '../../components/index.ts';
import { ScreenTitle } from './ScreenTitle.tsx';

/**
 * Any path no route matches. The window has no address bar to fix a bad path from, so this says
 * so in plain words and offers the way back home.
 */
export function NotFoundScreen() {
  const navigate = useNavigate();
  return (
    <Panel>
      <div className="flex flex-col gap-5">
        <ScreenTitle title="Nothing here">
          This screen does not exist or has moved. Your projects are not affected.
        </ScreenTitle>
        <div>
          <Button
            variant="primary"
            icon={<House />}
            onClick={() => {
              void navigate({ to: '/home' });
            }}
          >
            Go home
          </Button>
        </div>
      </div>
    </Panel>
  );
}
