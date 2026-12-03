import { useRouteContext } from '@tanstack/react-router';
import { useEffect } from 'react';

import { useSettings } from '../lib/use-settings.ts';
import { applyTheme } from './theme.ts';

/**
 * Applies the saved theme to the whole window and keeps it applied as it changes, so a change in
 * Settings shows at once without a restart. Until the settings load the tokens follow the OS.
 */
export function useAppTheme(): void {
  const { client } = useRouteContext({ from: '__root__' });
  const { state } = useSettings(client);
  const theme = state.status === 'ready' ? state.settings.theme : null;
  useEffect(() => {
    if (theme !== null) applyTheme(theme);
  }, [theme]);
}
