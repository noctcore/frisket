import { z } from 'zod';

/**
 * An absolute path on macOS, Linux or Windows: `/...`, a drive path `C:\...` or `C:/...`, or a
 * UNC path `\\server\share`. A relative path would resolve against whatever directory the
 * sidecar happens to run in. Checked by shape, since contracts do no IO.
 */
export const AbsolutePathSchema = z
  .string()
  .regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\])/, 'must be an absolute path');
