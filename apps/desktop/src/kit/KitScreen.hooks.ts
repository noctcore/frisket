import { useEffect, useReducer, useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';

/** The theme in the `theme` query parameter (`#/kit?theme=dark`), else the system's. */
export function themeFromSearch(search: string): ThemeMode {
  const theme = new URLSearchParams(search).get('theme');
  return theme === 'light' || theme === 'dark' ? theme : 'system';
}

/** With `view=agent` the kit shows the agent panel preview instead of the component sheets. */
export function viewFromSearch(search: string): 'sheets' | 'agent' {
  return new URLSearchParams(search).get('view') === 'agent' ? 'agent' : 'sheets';
}

function hashQuery(): string {
  const hash = window.location.hash;
  return hash.includes('?') ? hash.slice(hash.indexOf('?')) : '';
}

export interface KitShell {
  readonly view: 'sheets' | 'agent';
  readonly theme: ThemeMode;
  readonly setTheme: (theme: ThemeMode) => void;
  readonly railItem: string;
  readonly setRailItem: (id: string) => void;
}

/** The kit's shell state: the page theme (pinned on the root element) and the rail selection. */
export function useKitShell(): KitShell {
  // The app routes on the hash, so the kit's query string sits after the `?` inside it.
  const [theme, setTheme] = useState<ThemeMode>(() => themeFromSearch(hashQuery()));
  const [view] = useState(() => viewFromSearch(hashQuery()));
  const [railItem, setRailItem] = useState('tokens');
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    return () => {
      root.removeAttribute('data-theme');
    };
  }, [theme]);
  return { view, theme, setTheme, railItem, setRailItem };
}

export type ViewMode = 'preview' | 'code';
export type Stage = 'direction' | 'blocks' | 'design' | 'export';

export interface SheetState {
  readonly fallback: boolean;
  readonly askFirst: boolean;
  readonly view: ViewMode;
  readonly stage: Stage;
  readonly chipSelected: boolean;
  readonly contextChip: boolean;
  readonly dialogOpen: boolean;
}

export type SheetEvent =
  | { readonly type: 'toggle'; readonly key: 'fallback' | 'askFirst' | 'chipSelected' }
  | { readonly type: 'view'; readonly view: ViewMode }
  | { readonly type: 'stage'; readonly stage: Stage }
  | { readonly type: 'removeContext' }
  | { readonly type: 'dialog'; readonly open: boolean };

export const INITIAL_SHEET: SheetState = {
  fallback: true,
  askFirst: false,
  view: 'preview',
  stage: 'design',
  chipSelected: true,
  contextChip: true,
  dialogOpen: false,
};

export function sheetReducer(state: SheetState, event: SheetEvent): SheetState {
  switch (event.type) {
    case 'toggle':
      return { ...state, [event.key]: !state[event.key] };
    case 'view':
      return { ...state, view: event.view };
    case 'stage':
      return { ...state, stage: event.stage };
    case 'removeContext':
      return { ...state, contextChip: false };
    case 'dialog':
      return { ...state, dialogOpen: event.open };
  }
}

/** One theme pane's demo state; each pane keeps its own so the two can differ. */
export function useKitSheet() {
  const [state, dispatch] = useReducer(sheetReducer, INITIAL_SHEET);
  return { state, dispatch };
}
