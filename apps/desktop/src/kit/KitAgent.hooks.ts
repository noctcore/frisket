import type { PermissionMode } from '@frisket/contracts';
import { useState } from 'react';

/** The preview's own model and mode picks, so the chips behave as in the panel. */
export function useKitAgentChoices() {
  const [model, setModel] = useState('sonnet');
  const [mode, setMode] = useState<PermissionMode>('ask-before-shell');
  return { model, setModel, mode, setMode };
}

/** With `spacing=wcag` in the kit's query, the WCAG 1.4.12 text spacing override applies. */
export function useTextSpacingOverride(): boolean {
  const [on] = useState(() => window.location.hash.includes('spacing=wcag'));
  return on;
}
