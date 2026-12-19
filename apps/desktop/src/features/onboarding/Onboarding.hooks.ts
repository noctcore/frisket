import type { OnboardingStep, Settings, SettingsPatch, ToolDetection } from '@frisket/contracts';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import { useToast } from '../../components/index.ts';
import { pickGrant } from '../../lib/pick-grant.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import {
  useCopyCommand,
  useInstallOs,
  useOpenLoginDoc,
  useProviderDetection,
} from '../first-boot/FirstBoot.hooks.ts';
import { messageOf } from '../settings/message.ts';

export type ToolchainState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly tools: readonly ToolDetection[] }
  | { readonly status: 'failed' };

/** Ask the sidecar which of Node, Bun and Git are installed; `retry` asks again. */
export function useToolchain(client: SidecarClient): { state: ToolchainState; retry: () => void } {
  const [state, setState] = useState<ToolchainState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    client
      .request('toolchain.detect', {}, controller.signal)
      .then(({ tools }) => {
        if (!controller.signal.aborted) setState({ status: 'ready', tools });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'failed' });
      });
    return () => {
      controller.abort();
    };
  }, [client, attempt]);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);
  return { state, retry };
}

export type FolderPickState =
  | { readonly status: 'idle' }
  | { readonly status: 'picking' }
  | { readonly status: 'saving' }
  | { readonly status: 'saved'; readonly path: string }
  | { readonly status: 'failed'; readonly message: string };

/**
 * Choosing the projects folder: the native dialog, then `settings.update` with the grant, which
 * is where the sidecar checks the folder (it exists, Frisket can write to it, it is not a
 * network drive, the home folder or inside a project). Saved means checked. A cancelled dialog
 * changes nothing; a refused folder leaves the previous one in place and says why.
 */
export function useProjectsFolderPick(update: (patch: SettingsPatch) => Promise<Settings>): {
  state: FolderPickState;
  choose: () => Promise<void>;
} {
  const [state, setState] = useState<FolderPickState>({ status: 'idle' });
  const choose = useCallback(async () => {
    setState({ status: 'picking' });
    try {
      const picked = await pickGrant('projects-folder');
      if (picked === null) {
        setState({ status: 'idle' });
        return;
      }
      setState({ status: 'saving' });
      await update({ projectsFolder: { grantId: picked.grantId } });
      setState({ status: 'saved', path: picked.path });
    } catch (error) {
      setState({ status: 'failed', message: messageOf(error) });
    }
  }, [update]);
  return { state, choose };
}

/** Moves focus to `ref` each time `step` changes, but not when the screen first opens. */
export function useStepFocus(step: OnboardingStep, ref: RefObject<HTMLElement | null>): void {
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    ref.current?.focus();
  }, [step, ref]);
}

export interface OnboardingFlowInput {
  readonly client: SidecarClient;
  readonly settings: Settings;
  readonly update: (patch: SettingsPatch) => Promise<Settings>;
  readonly onFinish: () => void;
}

/**
 * Everything the steps need: where the person is (saved in the settings as they move), the CLI
 * and tool detection, the folder pick, and finishing. A failed save of the place never blocks
 * moving on; a failed save of the finish does, and its message is kept for the screen.
 */
export function useOnboardingFlow({ client, settings, update, onFinish }: OnboardingFlowInput) {
  const toast = useToast();
  const [step, setStep] = useState<OnboardingStep>(settings.onboardingStep);
  const [finish, setFinish] = useState<
    { status: 'idle' } | { status: 'saving' } | { status: 'failed'; message: string }
  >({ status: 'idle' });
  const headingRef = useRef<HTMLHeadingElement>(null);
  useStepFocus(step, headingRef);

  const detection = useProviderDetection(client);
  const toolchain = useToolchain(client);
  const [os, setOs] = useInstallOs();
  const copy = useCopyCommand();
  const openLoginDoc = useOpenLoginDoc();
  const folder = useProjectsFolderPick(update);

  const goTo = useCallback(
    (next: OnboardingStep) => {
      setStep(next);
      update({ onboardingStep: next }).catch(() => {
        toast.show({
          title: 'Could not save your place',
          description: 'If you quit now, setup starts again from the first step.',
          tone: 'warn',
        });
      });
    },
    [update, toast],
  );
  const finishSetup = useCallback(async () => {
    setFinish({ status: 'saving' });
    try {
      await update({ onboarded: true, onboardingStep: 'check-mac' });
      onFinish();
    } catch (error) {
      setFinish({ status: 'failed', message: messageOf(error) });
    }
  }, [update, onFinish]);
  const recheck = useCallback(() => {
    detection.retry();
    toolchain.retry();
  }, [detection, toolchain]);

  return {
    step,
    goTo,
    headingRef,
    detection,
    toolchain,
    os,
    setOs,
    copy,
    openLoginDoc,
    folder,
    finish,
    finishSetup,
    recheck,
  };
}
