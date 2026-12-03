import { DotTable } from '../components/index.ts';
import { useKitSheet } from './KitScreen.hooks.ts';
import {
  ActionsSection,
  FieldsSection,
  OverlaysSection,
  SelectionSection,
  SettingsSection,
  StatusSection,
} from './KitSections.tsx';

export interface KitSheetProps {
  readonly theme: 'light' | 'dark';
}

/** Every component once, pinned to one theme with data-theme on the pane. */
export function KitSheet({ theme }: KitSheetProps) {
  const { state, dispatch } = useKitSheet();
  const title = theme === 'light' ? 'Light' : 'Dark';
  return (
    <DotTable
      data-theme={theme}
      role="region"
      aria-label={`${title} theme`}
      className="flex min-w-0 flex-col gap-4 rounded-panel border border-line p-4 text-ink"
    >
      <h2 className="px-1 text-lg font-semibold text-ink">{title}</h2>
      <ActionsSection />
      <FieldsSection />
      <SelectionSection state={state} dispatch={dispatch} />
      <SettingsSection state={state} dispatch={dispatch} />
      <StatusSection />
      <OverlaysSection state={state} dispatch={dispatch} />
    </DotTable>
  );
}
