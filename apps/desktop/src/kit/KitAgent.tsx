import { Panel } from '../components/index.ts';
import { useComposerDraft, useOpenSet } from '../features/agent/AgentPanel.hooks.ts';
import { Composer } from '../features/agent/Composer.tsx';
import { ScrollToLatest } from '../features/agent/ScrollToLatest.tsx';
import { TurnView } from '../features/agent/TurnView.tsx';
import { KIT_CWD, KIT_DONE, KIT_RUNNING, KIT_STREAMING, KIT_WAITING } from './agent-fixtures.ts';
import { useKitAgentChoices, useTextSpacingOverride } from './KitAgent.hooks.ts';

const MODELS = [
  { id: 'sonnet', displayName: 'Sonnet', isDefault: true },
  { id: 'opus', displayName: 'Opus', isDefault: false },
];

const noop = () => undefined;
const reply = () => Promise.resolve();

/** One agent panel filled with the fixture turns: a finished turn and a running one. */
function AgentPreview({ className }: { readonly className: string }) {
  const { draft, setDraft, fieldRef } = useComposerDraft();
  const { isOpen, toggle } = useOpenSet();
  const { model, setModel, mode, setMode, attach } = useKitAgentChoices();
  const shared = {
    cwd: KIT_CWD,
    // The finished turn's steps start open, so the preview shows the rows.
    isOpen: (key: string) => (key === 'kit:1:0' ? !isOpen(key) : isOpen(key)),
    onToggle: toggle,
    onSuggest: setDraft,
    onRetry: noop,
    retryDisabled: false,
    permission: { allowSession: true, onReply: reply },
  };
  return (
    <Panel
      as="aside"
      title="Agent"
      flush
      className={`flex flex-col ${className}`}
      bodyClassName="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex flex-col gap-6 px-4 py-4">
        <TurnView {...shared} turn={KIT_DONE} turnKey="kit:1" latest />
        <TurnView {...shared} turn={KIT_RUNNING} turnKey="kit:2" latest={false} />
        <TurnView {...shared} turn={KIT_STREAMING} turnKey="kit:3" latest={false} />
        <TurnView {...shared} turn={KIT_WAITING} turnKey="kit:4" latest={false} />
        <ScrollToLatest atEnd={false} onClick={noop} />
      </div>
      <div className="flex flex-col gap-2 border-t border-line p-3">
        <Composer
          draft={draft}
          onDraft={setDraft}
          fieldRef={fieldRef}
          onSend={noop}
          onStop={noop}
          status={{ running: true, blocked: false, sending: false }}
          attach={attach}
          placeholder="Draft your next request"
          modelChoice={{ models: MODELS, model, locked: false, note: null, onChange: setModel }}
          modeChoice={{ mode, onChange: setMode }}
        />
      </div>
    </Panel>
  );
}

/**
 * The agent panel's pieces with realistic content, at the panel's narrowest width (380 px, its
 * width beside the proofs) and wide (its width when it takes the whole row). Open
 * `#/kit?view=agent` on the dev server, with `&theme=dark` for the dark theme.
 */
const TEXT_SPACING =
  '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }';

export function KitAgent() {
  const spacing = useTextSpacingOverride();
  return (
    <div className="flex flex-wrap items-start gap-4">
      {spacing ? <style>{TEXT_SPACING}</style> : null}
      <AgentPreview className="w-[380px] shrink-0" />
      <AgentPreview className="min-w-[380px] flex-1" />
    </div>
  );
}
