import type { ProjectErrorCode } from '@frisket/contracts';

/**
 * A project method failed for a reason the UI can explain. Becomes a `project-error` on the wire
 * with `projectCode`, so the message must never carry an absolute path (the home folder, the
 * user name): the UI already knows the project's path from the list.
 */
export class ProjectOperationError extends Error {
  readonly code: ProjectErrorCode;

  constructor(code: ProjectErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'ProjectOperationError';
  }
}
