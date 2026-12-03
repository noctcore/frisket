import { Outlet, useMatches } from '@tanstack/react-router';
import {
  Activity,
  BookOpen,
  Braces,
  Camera,
  FileText,
  GitPullRequest,
  House,
  Layers,
  LayoutGrid,
  Palette,
  Settings,
  ShieldCheck,
  Type,
  Wand,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { DotTable, SkipLink, Rail, type RailItem } from '../../components/index.ts';
import {
  CORE_PANELS,
  isStage,
  PANEL_LABELS,
  type PanelId,
  panelOn,
  STAGE_PANELS,
} from '../stages.ts';
import { useAppTheme } from '../theme.hooks.ts';
import { useRailNavigation, useShellLocation } from './ShellLayout.hooks.ts';
import { StageTabs } from './StageTabs.tsx';
import { TopBar } from './TopBar.tsx';

const PANEL_ICONS: Record<PanelId, ReactNode> = {
  pages: <FileText />,
  layers: <Layers />,
  tokens: <Braces />,
  captures: <Camera />,
  palette: <Palette />,
  type: <Type />,
  skills: <Wand />,
  library: <BookOpen />,
  blocks: <LayoutGrid />,
  checks: <Activity />,
  gate: <ShieldCheck />,
  handoff: <GitPullRequest />,
};

function panelItem(id: PanelId): RailItem {
  return { id, label: PANEL_LABELS[id], icon: PANEL_ICONS[id] };
}

const APP_ITEMS: readonly RailItem[] = [
  { id: 'home', label: 'Home', icon: <House /> },
  { id: 'settings', label: 'Settings', icon: <Settings /> },
];
const CORE_ITEMS = CORE_PANELS.map(panelItem);
const HOME_ITEM: readonly RailItem[] = [{ id: 'home', label: 'Home', icon: <House /> }];

/**
 * Home, settings and the project stages: the top bar, the 64 px rail floating on the left and the
 * screen on the dot table. Inside a project the rail shows the fixed core, then the stage's own
 * panels after a divider, and the top bar carries the stage tabs.
 */
export function ShellLayout() {
  useAppTheme();
  const location = useShellLocation();
  const { openPanel, openApp } = useRailNavigation(location);
  const crumb = useMatches({ select: (matches) => matches.at(-1)?.staticData.crumb });
  const { projectId, stage } = location;
  const inProject = projectId !== undefined && isStage(stage);
  const panel = inProject ? panelOn(stage, location.panel) : 'pages';
  const appCurrent = useMatches({
    select: (matches) =>
      matches.some((match) => match.routeId.endsWith('/settings')) ? 'settings' : 'home',
  });
  const rail = inProject ? (
    <Rail
      label="Panels"
      currentKind="true"
      core={CORE_ITEMS}
      stage={STAGE_PANELS[stage].map(panelItem)}
      footer={HOME_ITEM}
      current={panel}
      onSelect={(id) => {
        if (id === 'home') openApp(id);
        else openPanel(id);
      }}
    />
  ) : (
    <Rail label="App" core={APP_ITEMS} current={appCurrent} onSelect={openApp} />
  );
  return (
    <DotTable className="flex min-h-dvh flex-col">
      <SkipLink />
      <TopBar
        homeLink
        {...(inProject ? { crumb: projectId } : crumb === undefined ? {} : { crumb })}
        center={
          inProject ? <StageTabs projectId={projectId} current={stage} panel={panel} /> : null
        }
      />
      <div className="flex flex-1 items-start gap-3 px-3 pb-3">
        <aside className="sticky top-3">{rail}</aside>
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col gap-3 outline-none">
          <Outlet />
        </main>
      </div>
    </DotTable>
  );
}
