import type { GrantRef, ProviderDetection } from '@frisket/contracts';
import { CircleAlert, FlaskConical, FolderOpen, LoaderCircle, Save, Undo2 } from 'lucide-react';
import { useId } from 'react';

import { cx } from '../../components/cx.ts';
import { Button } from '../../components/index.ts';
import type { PickedGrant } from '../../lib/pick-grant.ts';
import { detectOs } from '../first-boot/install-commands.ts';
import { platformString } from '../first-boot/FirstBoot.hooks.ts';
import { pathIssueCopy } from './copy.ts';
import { type PathTest, useCliPick } from './Settings.hooks.ts';

export interface ClaudePathFieldProps {
  /** The saved override, or null to search PATH. */
  readonly saved: string | null;
  /** The live detection, to report a saved path that is not being used. */
  readonly detection: ProviderDetection | undefined;
  readonly pathTest: PathTest;
  readonly onTest: (candidate: PickedGrant) => void;
  /** Saves a picked CLI by its grant (null clears it); resolves false when the save failed. */
  readonly onSave: (claudePath: GrantRef | null) => Promise<boolean>;
}

/** What the last test said about `grantId`; nothing once another file was picked. */
function testResult(pathTest: PathTest, grantId: string): { text: string; ok: boolean } | null {
  if (pathTest.status === 'idle' || pathTest.grantId !== grantId) return null;
  if (pathTest.status === 'testing') return { text: 'Testing the file', ok: true };
  if (pathTest.status === 'failed')
    return { text: `Could not test: ${pathTest.message}`, ok: false };
  const detection = pathTest.detection;
  if (detection === undefined) return { text: 'The CLI was not reported.', ok: false };
  if (detection.pathOverrideIssue !== undefined) {
    return {
      text: pathIssueCopy(detection.pathOverrideIssue, detectOs(platformString())),
      ok: false,
    };
  }
  if (!detection.installed) return { text: 'No claude CLI answered at that path.', ok: false };
  const version =
    detection.version === undefined ? 'unknown version' : `version ${detection.version}`;
  return { text: `Works: claude ${version} answered.`, ok: true };
}

/**
 * Where the claude program lives, for machines where it is not on PATH. The program is chosen in
 * the system's file dialog (the app never runs a path typed into the page): Choose opens it, the
 * pick is tested at once, and Save keeps it. A saved path that fails the check is never used: the
 * last working claude keeps running and the reason shows.
 */
export function ClaudePathField({
  saved,
  detection,
  pathTest,
  onTest,
  onSave,
}: ClaudePathFieldProps) {
  const id = useId();
  const { pick, choose, clear, save } = useCliPick(onTest, onSave);
  const candidate = pick.status === 'picked' ? pick.candidate : null;
  const savedIssue =
    saved !== null && detection?.pathOverrideIssue !== undefined
      ? `${pathIssueCopy(detection.pathOverrideIssue, detectOs(platformString()))}${
          detection.executablePath === undefined
            ? ''
            : ` Frisket keeps using ${detection.executablePath}.`
        }`
      : undefined;
  const result =
    pick.status === 'failed'
      ? { text: pick.message, ok: false }
      : candidate === null
        ? null
        : testResult(pathTest, candidate.grantId);
  const testing = pathTest.status === 'testing';
  const describedBy = savedIssue === undefined ? `${id}-value` : `${id}-value ${id}-error`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <span id={`${id}-label`} className="text-sm font-medium text-ink">
          Claude CLI path
        </span>
        <p
          id={`${id}-value`}
          className={cx(
            'min-w-0 break-all text-sm',
            saved === null ? 'text-ink-2' : 'font-mono text-ink',
            savedIssue !== undefined && 'text-fail',
          )}
        >
          {saved ?? 'Found on PATH'}
        </p>
      </div>
      {candidate === null ? null : (
        <p className="min-w-0 break-all text-sm font-medium text-ink">
          Picked, not saved yet: <span className="font-mono">{candidate.path}</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          icon={<FolderOpen />}
          aria-describedby={describedBy}
          onClick={() => {
            void choose();
          }}
        >
          {saved === null && candidate === null ? 'Choose the CLI' : 'Choose another'}
        </Button>
        {candidate === null ? null : (
          <>
            <Button
              icon={testing ? <LoaderCircle className="animate-spin" /> : <FlaskConical />}
              onClick={() => {
                // Not disabled while testing, so focus stays here; the status line says Testing.
                if (!testing) onTest(candidate);
              }}
            >
              Test again
            </Button>
            <Button
              variant="primary"
              icon={<Save />}
              onClick={() => {
                void save();
              }}
            >
              Save
            </Button>
          </>
        )}
        {saved === null ? null : (
          <Button
            variant="ghost"
            icon={<Undo2 />}
            onClick={() => {
              clear();
              void onSave(null);
            }}
          >
            Use PATH
          </Button>
        )}
      </div>
      {savedIssue === undefined ? null : (
        <p id={`${id}-error`} className="flex items-start gap-1.5 text-sm font-medium text-fail">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {savedIssue}
        </p>
      )}
      <p
        role="status"
        className={result?.ok === false ? 'text-sm text-fail' : 'text-sm text-ink-2'}
      >
        {result === null ? '' : result.text}
      </p>
    </div>
  );
}
