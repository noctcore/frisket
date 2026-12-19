import { CircleAlert, CircleCheck, FolderOpen, LoaderCircle } from 'lucide-react';
import type { ReactNode, Ref } from 'react';

import { Button } from '../../components/index.ts';
import type { DesktopOs } from '../first-boot/install-commands.ts';
import type { FolderPickState } from './Onboarding.hooks.ts';
import type { FolderCheckState } from './OnboardingChecks.hooks.ts';
import { PLATFORM_COPY } from './tool-fixes.ts';

export interface StepHeadingProps {
  readonly title: string;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly children: ReactNode;
}

/** A step's opening: its one h1 (focus lands here when the step changes) and a line about it. */
export function StepHeading({ title, headingRef, children }: StepHeadingProps) {
  return (
    <header className="flex flex-col gap-1.5">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold leading-tight text-ink outline-none"
      >
        {title}
      </h1>
      <p className="max-w-prose text-pretty text-sm text-ink-2">{children}</p>
    </header>
  );
}

export interface ProjectsFolderBodyProps {
  readonly saved: string | null;
  readonly pick: FolderPickState;
  readonly check: FolderCheckState;
  readonly os: DesktopOs;
  readonly onChoose: () => void;
}

/** What the folder check last said, as one line for the status region. */
function folderStatus(
  pick: FolderPickState,
  check: FolderCheckState,
  saved: string | null,
): { text: string; fail: boolean } {
  if (pick.status === 'picking')
    return { text: 'Waiting for your choice in the dialog.', fail: false };
  if (pick.status === 'saving')
    return { text: 'Checking that the folder exists and can be written to.', fail: false };
  if (pick.status === 'failed') return { text: pick.message, fail: true };
  if (saved !== null && check.status === 'failed') return { text: check.message, fail: true };
  if (saved !== null && check.status !== 'ok') {
    return { text: 'Checking that the folder still exists and can be written to.', fail: false };
  }
  if (saved !== null)
    return { text: 'This folder exists and Frisket can write to it.', fail: false };
  return { text: 'Continue unlocks once you choose a folder.', fail: false };
}

/**
 * The projects folder: where Frisket puts new projects. It is chosen only in the system's folder
 * dialog (the page never takes a typed path), and the choice is checked and saved in one step, so
 * a folder shown as chosen is one that works.
 */
export function ProjectsFolderBody({ saved, pick, check, os, onChoose }: ProjectsFolderBodyProps) {
  const copy = PLATFORM_COPY[os];
  const busy = pick.status === 'picking' || pick.status === 'saving';
  const verified = saved !== null && check.status === 'ok';
  const status = folderStatus(pick, check, saved);
  const StatusIcon = status.fail ? CircleAlert : !verified || busy ? null : CircleCheck;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span id="folder-label" className="text-sm font-medium text-ink">
          Projects folder
        </span>
        <p className={saved === null ? 'text-sm text-ink-2' : 'mono break-all text-ink'}>
          {saved ?? `Not chosen yet. For example ${copy.exampleFolder}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          icon={busy ? <LoaderCircle className="animate-spin" /> : <FolderOpen />}
          aria-describedby="folder-help"
          onClick={() => {
            if (!busy) onChoose();
          }}
        >
          {saved === null ? 'Choose folder' : 'Choose another folder'}
        </Button>
        <p id="folder-help" className="min-w-0 flex-1 basis-60 text-sm text-ink-2">
          Opens {copy.fileManager}. {copy.typePathTip}
        </p>
      </div>
      <p
        role="status"
        className={
          status.fail
            ? 'flex items-start gap-1.5 text-sm font-medium text-fail'
            : 'flex items-start gap-1.5 text-sm text-ink-2'
        }
      >
        {StatusIcon === null ? null : (
          <StatusIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        )}
        {status.text}
      </p>
      <p className="max-w-prose text-pretty text-sm text-ink-2">
        Each project gets its own folder inside this one. Pick a folder you can find again, not your
        home folder or a drive, and not a network share.
      </p>
    </div>
  );
}
