import { Copy } from 'lucide-react';

import { Button } from '../../components/index.ts';

export interface CommandLineProps {
  readonly command: string;
  readonly onCopy: (command: string) => void;
}

/** A command to run, in mono at the 13 px floor, with a Copy button beside it. */
export function CommandLine({ command, onCopy }: CommandLineProps) {
  return (
    <div className="flex items-center gap-2 rounded-ctl border border-line bg-surface-2 py-1 pl-3 pr-1">
      <code className="mono min-w-0 flex-1 break-all py-1.5 text-ink sm:overflow-x-auto sm:whitespace-nowrap sm:break-normal">
        {command}
      </code>
      <Button
        size="sm"
        variant="ghost"
        icon={<Copy />}
        aria-label={`Copy ${command}`}
        onClick={() => {
          onCopy(command);
        }}
      >
        Copy
      </Button>
    </div>
  );
}
