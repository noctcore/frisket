import { Outlet, useMatches } from '@tanstack/react-router';

import { DotTable, SkipLink } from '../../components/index.ts';
import { TopBar } from './TopBar.tsx';

/** First boot and onboarding: the top bar and one centred column, no rail yet. */
export function SetupLayout() {
  const crumb = useMatches({ select: (matches) => matches.at(-1)?.staticData.crumb });
  return (
    <DotTable className="flex min-h-dvh flex-col">
      <SkipLink />
      <TopBar {...(crumb === undefined ? {} : { crumb })} />
      <main id="main" tabIndex={-1} className="flex flex-1 flex-col px-4 pb-8 outline-none">
        <Outlet />
      </main>
    </DotTable>
  );
}
