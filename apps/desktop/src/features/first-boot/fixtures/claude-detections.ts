import { type ProviderDetection, ProviderDetectionSchema } from '@frisket/contracts';

import RAW from './claude-detections.json';

export type DetectionName = keyof typeof RAW;

/**
 * What the real detector returns for each CLI state: claude-detections.json, written and checked
 * by the providers package against `detectClaude`, parsed through the contract schema so the
 * tests get the real types (JSON imports widen `auth` to string).
 */
export const DETECTED = Object.fromEntries(
  Object.entries(RAW).map(([name, detection]) => [name, ProviderDetectionSchema.parse(detection)]),
) as Record<DetectionName, ProviderDetection>;
