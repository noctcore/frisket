import { Switch } from '../../components/index.ts';

export interface ApiKeyFieldProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

/**
 * The API key opt-in. Off by default so a key left in the shell never replaces the Claude login.
 * The UI cannot see Frisket's start environment, so the copy says when the variable decides.
 */
export function ApiKeyField({ checked, onChange }: ApiKeyFieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <Switch
        trailing
        label="Allow an API key from the environment"
        description="When on, an ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in your environment is passed to the CLI, and prompts can be billed to that Anthropic API account instead of your Claude plan."
        checked={checked}
        onCheckedChange={onChange}
      />
      <p className="text-sm text-ink-2">
        If FRISKET_ALLOW_API_KEY was set when Frisket started, it decides instead of this switch: 1
        allows the key, any other value keeps it out. Frisket cannot tell from here whether it is
        set.
      </p>
    </div>
  );
}
