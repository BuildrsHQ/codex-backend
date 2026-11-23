import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

export const MODEL_PREFERENCE_KEY = 'buildrs-ai-model-preference';

export function readModelPreference() {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MODEL_PREFERENCE_KEY) || 'null');
    if (!parsed?.provider || !parsed?.model) return null;
    // Some older preferences stored the provider id as the model, which the
    // delegate route rejects. Treat that as "use the provider default".
    if (parsed.model === parsed.provider) {
      window.localStorage.removeItem(MODEL_PREFERENCE_KEY);
      return null;
    }
    return parsed;
  } catch {
    window.localStorage.removeItem(MODEL_PREFERENCE_KEY);
    return null;
  }
}

export function saveModelPreference(choice) {
  if (typeof window === 'undefined' || !choice?.provider || !choice?.model) return;
  window.localStorage.setItem(MODEL_PREFERENCE_KEY, JSON.stringify(choice));
}

/**
 * Model picker backed by the deployment's real provider configuration
 * (GET /api/ai-pair/providers). Cloud providers are pinned to one model; local
 * providers expose the models the local bridge reports.
 */
export default function ModelSelect({ value, onChange, id = 'ai-model', disabled = false, hint }) {
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch('/api/ai-pair/providers')
      .then((data) => {
        if (!active) return;
        const list = (data.providers || []).flatMap((provider) => {
          const models = provider.type === 'cloud' ? [provider.model] : provider.models || [];
          return models.filter(Boolean).map((model) => ({
            provider: provider.key,
            model,
            providerName: provider.name || provider.key,
          }));
        });
        setOptions(list);
        if (!value && list.length) onChange(list[0]);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || 'Could not load AI models.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
    // The list only depends on the deployment config; `value` changes must not
    // refetch it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedKey = value ? `${value.provider}::${value.model}` : '';

  return (
    <div className="tsk-model-select">
      <label className="tsk-delegate-field" htmlFor={id}>
        AI model
        <select
          id={id}
          value={selectedKey}
          disabled={disabled || loading || !options.length}
          onChange={(event) => {
            const next = options.find((option) => `${option.provider}::${option.model}` === event.target.value);
            if (next) onChange({ provider: next.provider, model: next.model });
          }}
        >
          {loading && <option value="">Loading models…</option>}
          {!loading && !options.length && <option value="">No AI providers are configured</option>}
          {!loading && options.map((option) => (
            <option key={`${option.provider}::${option.model}`} value={`${option.provider}::${option.model}`}>
              {option.providerName} · {option.model}
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <p className="tsk-model-select-error">{error}</p>
      ) : (
        <p className="tsk-delegate-hint">{hint || 'The model this run uses. Change it and later runs use the new pick.'}</p>
      )}
    </div>
  );
}
