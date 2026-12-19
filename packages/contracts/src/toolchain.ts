import { z } from 'zod';

/** The tools Frisket checks besides the agent CLI: what a generated project is built and tracked with. */
export const ToolIdSchema = z.enum(['node', 'bun', 'git']);
export type ToolId = z.infer<typeof ToolIdSchema>;

/**
 * What `toolchain.detect` found for one tool. `installed` is true when the program answered its
 * version query; `version` is the number it reported, when it could be read.
 */
export const ToolDetectionSchema = z.object({
  toolId: ToolIdSchema,
  displayName: z.string(),
  installed: z.boolean(),
  version: z.string().optional(),
});
export type ToolDetection = z.infer<typeof ToolDetectionSchema>;

export const ToolchainDetectParamsSchema = z.object({});
export const ToolchainDetectResultSchema = z.object({ tools: z.array(ToolDetectionSchema) });
