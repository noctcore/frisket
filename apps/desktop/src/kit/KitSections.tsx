import {
  ArrowUp,
  Check,
  Code,
  Copy,
  Eye,
  Paperclip,
  Plus,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Dispatch, ReactNode } from 'react';

import {
  Button,
  Chip,
  Dialog,
  IconButton,
  Input,
  Panel,
  ProgressBar,
  SegmentedControl,
  StatusPill,
  Switch,
  Tabs,
  Textarea,
  Tooltip,
  useToast,
} from '../components/index.ts';
import type { SheetEvent, SheetState, Stage, ViewMode } from './KitScreen.hooks.ts';

interface SheetSectionProps {
  readonly state: SheetState;
  readonly dispatch: Dispatch<SheetEvent>;
}

export type SelectionSectionProps = SheetSectionProps;
export type SettingsSectionProps = SheetSectionProps;
export type OverlaysSectionProps = SheetSectionProps;

interface RowProps {
  readonly label: string;
  readonly children: ReactNode;
}

/** One labelled row of specimens inside a section. */
function Row({ label, children }: RowProps) {
  return (
    <div className="grid gap-2 sm:grid-cols-[7.5rem_1fr] sm:items-center">
      <p className="text-sm text-ink-3">{label}</p>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export function ActionsSection() {
  return (
    <Panel as="div" title="Actions">
      <div className="flex flex-col gap-4">
        <Row label="Variants">
          <Button variant="primary" icon={<Check />}>
            Apply
          </Button>
          <Button icon={<Eye />}>Compare</Button>
          <Button variant="ghost">Discard</Button>
        </Row>
        <Row label="Small">
          <Button size="sm" variant="primary">
            Propose
          </Button>
          <Button size="sm" icon={<Send />}>
            Send to agent
          </Button>
          <Button size="sm" variant="ghost">
            Resolve
          </Button>
        </Row>
        <Row label="Busy">
          <Button variant="primary" busy>
            Checking
          </Button>
          <Button size="sm" busy icon={<Send />}>
            Sending
          </Button>
        </Row>
        <Row label="Disabled">
          <Button variant="primary" disabled>
            Open pull request
          </Button>
          <Button disabled>Compare</Button>
        </Row>
        <Row label="Icon only">
          <IconButton label="New thread" icon={<Plus />} />
          <IconButton label="Copy" icon={<Copy />} variant="secondary" />
          <IconButton label="Panel settings" icon={<SlidersHorizontal />} size="sm" />
          <IconButton label="Delete page" icon={<Trash2 />} disabled />
        </Row>
      </div>
    </Panel>
  );
}

export function FieldsSection() {
  return (
    <Panel as="div" title="Fields">
      <div className="flex flex-col gap-4">
        <Input
          label="Project name"
          placeholder="Ledgerly site"
          hint="Shown in the title bar and the pull request."
        />
        <Input
          label="Claude path"
          defaultValue="/usr/local/bin/claud"
          error="Nothing runs at this path."
        />
        <div className="flex items-end gap-2">
          <Input
            label="Request for the selection"
            hideLabel
            placeholder="Make it 48 px tall at every size"
            fieldClassName="flex-1"
          />
          <Button>Propose</Button>
        </div>
        <Textarea label="Reason for allowing" placeholder="Why this warning is fine on this page" />
        <Input label="Disabled" defaultValue="~/Projects" disabled />
      </div>
    </Panel>
  );
}

const VIEWS = [
  { value: 'preview', label: 'Preview', icon: <Eye /> },
  { value: 'code', label: 'Code', icon: <Code /> },
] as const satisfies readonly { value: ViewMode; label: string; icon: ReactNode }[];

const STAGE_COPY: Record<Stage, string> = {
  direction: 'References, palette and type for the project.',
  blocks: 'The page flow: pages, links and suggested blocks.',
  design: 'Live proofs at desktop, tablet and mobile sizes.',
  export: 'The gate, the Figma build and the code handoff.',
};

export function SelectionSection({ state, dispatch }: SelectionSectionProps) {
  const stages = (Object.keys(STAGE_COPY) as Stage[]).map((stage) => ({
    value: stage,
    label: stage.charAt(0).toUpperCase() + stage.slice(1),
    content: <p className="py-1 text-sm text-ink-2">{STAGE_COPY[stage]}</p>,
  }));
  const contextChip = state.contextChip ? (
    <Chip
      onRemove={() => {
        dispatch({ type: 'removeContext' });
      }}
      removeLabel="context Button, Hero.tsx:42"
    >
      Context: Button, Hero.tsx:42
    </Chip>
  ) : (
    <span className="text-sm text-ink-3">Context removed</span>
  );
  return (
    <Panel as="div" title="Selection">
      <div className="flex flex-col gap-4">
        <Row label="Chips">
          <Chip>impeccable</Chip>
          <Chip
            selected={state.chipSelected}
            onToggle={() => {
              dispatch({ type: 'toggle', key: 'chipSelected' });
            }}
          >
            Landing page
          </Chip>
          {contextChip}
        </Row>
        <Row label="Segmented">
          <SegmentedControl
            label="Proof view"
            options={VIEWS}
            value={state.view}
            onChange={(view) => {
              dispatch({ type: 'view', view });
            }}
          />
        </Row>
        <Tabs
          label="Stage"
          items={stages}
          value={state.stage}
          onChange={(stage) => {
            dispatch({ type: 'stage', stage });
          }}
        />
      </div>
    </Panel>
  );
}

export function SettingsSection({ state, dispatch }: SettingsSectionProps) {
  return (
    <Panel as="div" title="Switches">
      <div className="flex flex-col divide-y divide-line">
        <Switch
          trailing
          className="pb-3"
          label="Fall back to Codex when Claude Code hits a limit"
          description="I finish the current step with the fallback and tell you in the thread."
          checked={state.fallback}
          onCheckedChange={() => {
            dispatch({ type: 'toggle', key: 'fallback' });
          }}
        />
        <Switch
          trailing
          className="py-3"
          label="Ask before running shell commands"
          description="Installs, builds and git commands wait for your yes."
          checked={state.askFirst}
          onCheckedChange={() => {
            dispatch({ type: 'toggle', key: 'askFirst' });
          }}
        />
        <Switch
          className="pt-3"
          label="Propose first"
          checked
          disabled
          onCheckedChange={() => undefined}
        />
      </div>
    </Panel>
  );
}

export function StatusSection() {
  return (
    <Panel as="div" title="Status">
      <div className="flex flex-col gap-4">
        <Row label="Pills">
          <StatusPill tone="pass">Logged in</StatusPill>
          <StatusPill tone="warn">Not logged in</StatusPill>
          <StatusPill tone="fail">40 of 44 px</StatusPill>
          <StatusPill tone="pass" />
        </Row>
        <ProgressBar label="Capturing quietcapital.com" value={62} />
        <ProgressBar label="Checks" value={8} max={9} valueText="8 of 9" />
        <ProgressBar label="Rendering proofs" />
      </div>
    </Panel>
  );
}

export function OverlaysSection({ state, dispatch }: OverlaysSectionProps) {
  const toast = useToast();
  const close = () => {
    dispatch({ type: 'dialog', open: false });
  };
  return (
    <Panel as="div" title="Overlays">
      <div className="flex flex-col gap-4">
        <Row label="Tooltip">
          <Tooltip content="Runs on every change" side="top">
            {(trigger) => (
              <Button size="sm" icon={<Sparkles />} {...trigger}>
                Live checks
              </Button>
            )}
          </Tooltip>
          <IconButton label="Attach a file" icon={<Paperclip />} variant="secondary" size="sm" />
          <IconButton label="Send" icon={<ArrowUp />} variant="secondary" size="sm" />
        </Row>
        <Row label="Dialog">
          <Button
            onClick={() => {
              dispatch({ type: 'dialog', open: true });
            }}
          >
            Discard proposal
          </Button>
        </Row>
        <Row label="Toast">
          <Button
            size="sm"
            onClick={() => {
              toast.show({
                tone: 'pass',
                title: 'Applied to Hero.tsx:18',
                description: 'All three proofs updated.',
              });
            }}
          >
            Pass
          </Button>
          <Button
            size="sm"
            onClick={() => {
              toast.show({
                tone: 'fail',
                title: 'Gate blocked',
                description: 'One check failed on mobile.',
                action: { label: 'Open in Design', onAction: () => undefined },
              });
            }}
          >
            Fail with action
          </Button>
        </Row>
      </div>
      <Dialog
        open={state.dialogOpen}
        onClose={close}
        title="Discard this proposal?"
        description="The diff on Button goes away. The proofs stay as they are now."
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              Keep it
            </Button>
            <Button variant="primary" onClick={close} data-autofocus>
              Discard
            </Button>
          </>
        }
      />
    </Panel>
  );
}
