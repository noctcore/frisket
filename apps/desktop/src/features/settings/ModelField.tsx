import { Select } from '../../components/index.ts';
import type { ModelsState } from './SettingsQueries.hooks.ts';

export interface ModelFieldProps {
  readonly models: ModelsState;
  /** The saved model id, or null for the provider's default. */
  readonly value: string | null;
  readonly onChange: (model: string | null) => void;
}

/** The model new sessions use, from the provider's own list; empty means the provider default. */
export function ModelField({ models, value, onChange }: ModelFieldProps) {
  const list = models.status === 'ready' ? models.models : [];
  const fallback = list.find((model) => model.isDefault);
  const options = [
    {
      value: '',
      label:
        fallback === undefined ? 'Provider default' : `Provider default (${fallback.displayName})`,
    },
    ...list.map((model) => ({
      value: model.id,
      label:
        model.description === undefined
          ? model.displayName
          : `${model.displayName}, ${model.description.toLowerCase()}`,
    })),
  ];
  const hint =
    models.status === 'failed'
      ? `Could not load the models (${models.message}).`
      : 'Used for new sessions. A session keeps the model it started with.';
  return (
    <Select
      label="Model"
      options={options}
      value={value ?? ''}
      disabled={models.status !== 'ready'}
      hint={hint}
      onChange={(event) => {
        onChange(event.target.value === '' ? null : event.target.value);
      }}
      fieldClassName="max-w-sm"
    />
  );
}
