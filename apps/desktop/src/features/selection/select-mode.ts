import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether the person has Select on, per project. Selecting is opt in: every project starts with
 * it off, and the choice lasts for the session (it is not saved), so each launch starts off too.
 */
export class SelectModeStore {
  private on = new Set<string>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ReadonlySet<string> => this.on;

  isOn(projectId: string): boolean {
    return this.on.has(projectId);
  }

  set(projectId: string, value: boolean): void {
    if (this.on.has(projectId) === value) return;
    const next = new Set(this.on);
    if (value) next.add(projectId);
    else next.delete(projectId);
    this.on = next;
    for (const listener of [...this.listeners]) listener();
  }
}

/** The app's Select choices, by project. */
export const selectModeStore = new SelectModeStore();

/** The key that flips Select (Alt+S), used by the shortcut and shown in the tooltip. */
export const SELECT_SHORTCUT = { code: 'KeyS', label: 'Alt+S' } as const;

/** Select's state for a project and a setter; off until turned on. */
export function useSelectMode(
  projectId: string,
  store: SelectModeStore = selectModeStore,
): readonly [boolean, (value: boolean) => void] {
  const all = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const set = useCallback(
    (value: boolean) => {
      store.set(projectId, value);
    },
    [store, projectId],
  );
  return [all.has(projectId), set];
}
