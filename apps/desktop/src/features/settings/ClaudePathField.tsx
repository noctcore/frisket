import type { ProviderDetection } from '@frisket/contracts';
import { CircleAlert, FlaskConical, LoaderCircle, Save, Undo2 } from 'lucide-react';
import { useId } from 'react';

import { cx } from '../../components/cx.ts';
import { Button, Input } from '../../components/index.ts';
import { PATH_ISSUE_COPY } from './copy.ts';
import { type PathTest, usePathDraft, useSaveOnLeave } from './Settings.hooks.ts';

export interface ClaudePathFieldProps {
  /** The saved override, or null to search PATH. */
  readonly saved: string | null;
  /** The live detection, to report a saved path that is not being used. */
  readonly detection: ProviderDetection | undefined;
  readonly pathTest: PathTest;
  readonly onTest: (path: string) => void;
  /** Saves the override (null clears it); resolves false when the save failed. */
  readonly onSave: (path: string | null) => Promise<boolean>;
}

/** What the last test said about `path`; nothing once the typed path is no longer the tested one. */
function testResult(pathTest: PathTest, path: string): { text: string; ok: boolean } | null {
  if (pathTest.status === 'idle' || pathTest.path !== path) return null;
  if (pathTest.status === 'testing') return { text: 'Testing the path', ok: true };
  if (pathTest.status === 'failed')
    return { text: `Could not test: ${pathTest.message}`, ok: false };
  const detection = pathTest.detection;
  if (detection === undefined) return { text: 'The CLI was not reported.', ok: false };
  if (detection.pathOverrideIssue !== undefined) {
    return { text: PATH_ISSUE_COPY[detection.pathOverrideIssue], ok: false };
  }
  if (!detection.installed) return { text: 'No claude CLI answered at that path.', ok: false };
  const version =
    detection.version === undefined ? 'unknown version' : `version ${detection.version}`;
  return { text: `Works: claude ${version} answered.`, ok: true };
}

/**
 * Where the claude program lives, for machines where it is not on PATH. Test tries the typed path
 * without saving it. A typed path that differs from the saved one says it is not saved and offers
 * Save; it also saves on Enter, or when focus leaves the field for anything but Test. A saved path
 * that fails the check is never used: the last working claude keeps running and the reason shows.
 */
export function ClaudePathField({
  saved,
  detection,
  pathTest,
  onTest,
  onSave,
}: ClaudePathFieldProps) {
  const [draft, setDraft] = usePathDraft(saved);
  const id = useId();
  const trimmed = draft.trim();
  const next = trimmed === '' ? null : trimmed;
  const unsaved = next !== saved;
  const commit = () => {
    if (unsaved) void onSave(next);
  };
  const { testButton, onBlur } = useSaveOnLeave(commit);
  const savedIssue =
    saved !== null && detection?.pathOverrideIssue !== undefined
      ? `${PATH_ISSUE_COPY[detection.pathOverrideIssue]}${
          detection.executablePath === undefined
            ? ''
            : ` Frisket keeps using ${detection.executablePath}.`
        }`
      : undefined;
  const result = testResult(pathTest, trimmed);
  const testing = pathTest.status === 'testing';
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <Input
          label="Claude CLI path"
          placeholder="Found on PATH"
          spellCheck={false}
          autoComplete="off"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onBlur={onBlur}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit();
          }}
          aria-describedby={savedIssue === undefined ? `${id}-hint` : `${id}-hint ${id}-error`}
          aria-invalid={savedIssue === undefined ? undefined : true}
          fieldClassName="min-w-0 flex-1 basis-72"
          className={cx(
            'font-mono placeholder:font-sans',
            savedIssue !== undefined && 'border-fail',
          )}
        />
        <div className="flex gap-2">
          <Button
            ref={testButton}
            icon={testing ? <LoaderCircle className="animate-spin" /> : <FlaskConical />}
            disabled={trimmed === ''}
            onClick={() => {
              // Not disabled while testing, so focus stays here; the status line says Testing.
              if (!testing) onTest(trimmed);
            }}
          >
            Test
          </Button>
          {unsaved ? (
            <Button variant="primary" icon={<Save />} onClick={commit}>
              Save
            </Button>
          ) : null}
          {saved === null ? null : (
            <Button
              variant="ghost"
              icon={<Undo2 />}
              onClick={() => {
                setDraft('');
                void onSave(null);
              }}
            >
              Use PATH
            </Button>
          )}
        </div>
      </div>
      <p
        id={`${id}-hint`}
        className={unsaved ? 'text-sm font-medium text-ink' : 'text-sm text-ink-2'}
      >
        {unsaved
          ? 'Not saved yet. Press Save or Enter to use it; Test does not save.'
          : 'Leave empty to find claude on PATH.'}
      </p>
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
