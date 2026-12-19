import { ProjectOperationError } from './errors.ts';
import type { ProjectsHost } from './projects-host.ts';

/**
 * A projects host with no projects folder, for tests and tools that must not touch the disk:
 * the list is empty and every other method fails with `projects-folder-unset`.
 */
export function stubProjects(overrides: Partial<ProjectsHost> = {}): ProjectsHost {
  const unset = (): Promise<never> =>
    Promise.reject(new ProjectOperationError('projects-folder-unset', 'No projects folder.'));
  return {
    create: unset,
    list: () => Promise.resolve([]),
    open: unset,
    rootOf: unset,
    rename: unset,
    remove: unset,
    checkSavedProjectsFolder: unset,
    locate: unset,
    saveSession: unset,
    checkProjectsFolder: () => Promise.resolve(),
    ...overrides,
  };
}
