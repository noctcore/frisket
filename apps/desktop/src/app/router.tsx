import {
  createHashHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';

import type { SettingsSectionId } from '../features/settings/SettingsView.tsx';
import type { SidecarClient } from '../lib/sidecar-client.ts';
import { AppRoot } from './AppRoot.tsx';
import { BootGate, safeNext } from './boot-gate.ts';
import { kitRoute } from './kit-route.ts';
import { readLastRoute } from './last-route.ts';
import { BootScreen } from './screens/BootScreen.tsx';
import { FirstBootScreen } from './screens/FirstBootScreen.tsx';
import { HomeScreen } from './screens/HomeScreen.tsx';
import { NotFoundScreen } from './screens/NotFoundScreen.tsx';
import { OnboardingScreen } from './screens/OnboardingScreen.tsx';
import { ProjectStageScreen } from './screens/ProjectStageScreen.tsx';
import { SETTINGS_SECTIONS, SettingsScreen } from './screens/SettingsScreen.tsx';
import { SetupLayout } from './shell/SetupLayout.tsx';
import { ShellLayout } from './shell/ShellLayout.tsx';
import { DEFAULT_PANEL, FIRST_STAGE, isStage, panelOn } from './stages.ts';

export interface RouterContext {
  readonly client: SidecarClient;
  readonly boot: BootGate;
}

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** The breadcrumb after the product name in the top bar. */
    readonly crumb?: string;
  }
}

const rootRoute = createRootRouteWithContext<RouterContext>()({ component: AppRoot });

/**
 * Sends any screen opened before the boot check (a reload, a deep link) through the start route,
 * which returns to it once the CLI and settings are known to be fine.
 */
function requireBoot({
  context,
  location,
}: {
  context: RouterContext;
  location: { href: string };
}): void {
  if (context.boot.isDone) return;
  redirect({ to: '/', search: { next: location.href }, replace: true, throw: true });
}

const setupLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'setup',
  component: SetupLayout,
});
const shellLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'shell',
  component: ShellLayout,
  beforeLoad: requireBoot,
});

interface BootSearch {
  readonly next?: string | undefined;
}

const bootRoute = createRoute({
  getParentRoute: () => setupLayout,
  path: '/',
  validateSearch: (search: Record<string, unknown>): BootSearch => ({
    next: safeNext(search.next),
  }),
  component: function BootRouteScreen() {
    // Checked again here: the router keeps raw search keys next to the validated ones.
    const next = safeNext(bootRoute.useSearch().next);
    return <BootScreen {...(next === undefined ? {} : { next })} />;
  },
});
const firstBootRoute = createRoute({
  getParentRoute: () => setupLayout,
  path: 'first-boot',
  beforeLoad: requireBoot,
  component: FirstBootScreen,
  staticData: { crumb: 'First launch' },
});
const onboardingRoute = createRoute({
  getParentRoute: () => setupLayout,
  path: 'onboarding',
  beforeLoad: requireBoot,
  component: OnboardingScreen,
  staticData: { crumb: 'Setup' },
});

const homeRoute = createRoute({
  getParentRoute: () => shellLayout,
  path: 'home',
  component: HomeScreen,
});
interface SettingsSearch {
  readonly section?: SettingsSectionId | undefined;
}

const settingsRoute = createRoute({
  getParentRoute: () => shellLayout,
  path: 'settings',
  validateSearch: (search: Record<string, unknown>): SettingsSearch => ({
    section: SETTINGS_SECTIONS.find((id) => id === search.section),
  }),
  component: function SettingsRouteScreen() {
    const { section } = settingsRoute.useSearch();
    return <SettingsScreen section={section ?? 'agent'} />;
  },
  staticData: { crumb: 'Settings' },
});

/** A project without a stage opens where it was left, else at the first stage. */
const projectRoute = createRoute({
  getParentRoute: () => shellLayout,
  path: 'projects/$projectId',
  beforeLoad: ({ params }) => {
    const last = readLastRoute(params.projectId);
    redirect({
      to: '/projects/$projectId/$stage',
      params: { projectId: params.projectId, stage: last?.stage ?? FIRST_STAGE },
      search: { panel: last?.panel ?? DEFAULT_PANEL },
      replace: true,
      throw: true,
    });
  },
});

interface StageSearch {
  readonly panel?: string;
}

const stageRoute = createRoute({
  getParentRoute: () => shellLayout,
  path: 'projects/$projectId/$stage',
  validateSearch: (search: Record<string, unknown>): StageSearch =>
    typeof search.panel === 'string' ? { panel: search.panel } : {},
  beforeLoad: ({ params }) => {
    if (isStage(params.stage)) return;
    redirect({
      to: '/projects/$projectId/$stage',
      params: { projectId: params.projectId, stage: FIRST_STAGE },
      replace: true,
      throw: true,
    });
  },
  component: function StageRouteScreen() {
    const { projectId, stage } = stageRoute.useParams();
    const { panel } = stageRoute.useSearch();
    if (!isStage(stage)) return null;
    return <ProjectStageScreen projectId={projectId} stage={stage} panel={panelOn(stage, panel)} />;
  },
});

/** Every path no other route matches, such as `/nope` or `/projects/a/b/c`, inside the shell. */
const notFoundRoute = createRoute({
  getParentRoute: () => shellLayout,
  path: '$',
  component: NotFoundScreen,
  staticData: { crumb: 'Not found' },
});

const routeTree = rootRoute.addChildren([
  setupLayout.addChildren([bootRoute, firstBootRoute, onboardingRoute]),
  shellLayout.addChildren([homeRoute, settingsRoute, projectRoute, stageRoute, notFoundRoute]),
  ...(import.meta.env.DEV ? [kitRoute(rootRoute)] : []),
]);

/**
 * The app's router. Hash history, because the release build is served from the app bundle where
 * a reload on a deep path has no server to fall back to index.html.
 */
export function createAppRouter(
  client: SidecarClient,
  history: RouterHistory = createHashHistory(),
) {
  return createRouter({
    routeTree,
    history,
    context: { client, boot: new BootGate() },
    defaultPreload: false,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
