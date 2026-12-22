import {
  Activity,
  Braces,
  CircleHelp,
  FileText,
  Layers,
  LayoutGrid,
  Monitor,
  Moon,
  Sun,
} from 'lucide-react';
import type { ReactNode } from 'react';

import {
  DotTable,
  Panel,
  Rail,
  type RailItem,
  SegmentedControl,
  SkipLink,
  ToastProvider,
} from '../components/index.ts';
import { type ThemeMode, useKitShell } from './KitScreen.hooks.ts';
import { KitAgent } from './KitAgent.tsx';
import { KitSheet } from './KitSheet.tsx';

const CORE: readonly RailItem[] = [
  { id: 'pages', label: 'Pages', icon: <FileText /> },
  { id: 'layers', label: 'Layers', icon: <Layers /> },
  { id: 'tokens', label: 'Tokens', icon: <Braces /> },
];
const STAGE: readonly RailItem[] = [
  { id: 'blocks', label: 'Blocks', icon: <LayoutGrid /> },
  { id: 'checks', label: 'Checks', icon: <Activity /> },
];
const FOOTER: readonly RailItem[] = [{ id: 'help', label: 'Help', icon: <CircleHelp /> }];

const THEMES = [
  { value: 'system', label: 'System', icon: <Monitor /> },
  { value: 'light', label: 'Light', icon: <Sun /> },
  { value: 'dark', label: 'Dark', icon: <Moon /> },
] as const satisfies readonly { value: ThemeMode; label: string; icon: ReactNode }[];

/**
 * The dev-only component kit: every component in both themes, side by side. Open `#/kit` on the
 * dev server (add `?theme=dark` to pin the page theme).
 */
export function KitScreen() {
  const { view, theme, setTheme, railItem, setRailItem } = useKitShell();
  return (
    <ToastProvider>
      <SkipLink />
      <DotTable className="flex min-h-dvh gap-2 p-2 sm:gap-4 sm:p-4">
        <aside className="sticky top-4 self-start">
          <Rail
            label="Kit sections"
            core={CORE}
            stage={STAGE}
            footer={FOOTER}
            current={railItem}
            onSelect={setRailItem}
          />
        </aside>
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col gap-4 outline-none">
          <Panel>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="mr-auto">
                <h1 tabIndex={-1} className="text-lg font-semibold text-ink outline-none">
                  Component kit
                </h1>
                <p className="text-sm text-ink-2">
                  Every component in both themes. Dev builds only.
                </p>
              </div>
              <SegmentedControl
                label="Page theme"
                options={THEMES}
                value={theme}
                onChange={setTheme}
              />
            </div>
          </Panel>
          {view === 'agent' ? (
            <KitAgent />
          ) : (
            <div className="grid gap-4 xl:grid-cols-2">
              <KitSheet theme="light" />
              <KitSheet theme="dark" />
            </div>
          )}
        </main>
      </DotTable>
    </ToastProvider>
  );
}
