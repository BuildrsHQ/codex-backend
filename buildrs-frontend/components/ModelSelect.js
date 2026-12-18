import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import CustomSelect from './CustomSelect';

export const MODEL_PREFERENCE_KEY = 'buildrs-ai-model-preference';

export function formatModelDisplayName(model, providerName) {
  if (!model) return 'Claude Sonnet 3.5';
  let friendly = model;
  if (model.includes('claude-sonnet-5.5') || model.includes('claude-3-5-sonnet') || model.includes('claude-sonnet-5')) {
    friendly = 'Claude Sonnet 3.5 (Primary)';
  } else if (model.includes('claude-haiku-5.5') || model.includes('claude-3-5-haiku') || model.includes('claude-haiku')) {
    friendly = 'Claude Haiku 3.5 (Fast)';
  } else if (model.includes('claude-3-opus') || model.includes('claude-fable') || model.includes('opus')) {
    friendly = 'Claude Opus 3 (Deep Reasoning)';
  }
  return providerName ? `${providerName} · ${friendly}` : friendly;
}

export function readModelPreference() {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MODEL_PREFERENCE_KEY) || 'null');
    if (!parsed?.provider || !parsed?.model) return null;
    // Purge removed providers/models such as groq
    if (
      parsed.provider === 'groq' ||
      parsed.model?.toLowerCase().includes('groq') ||
      parsed.model === 'openai/gpt-oss-120b'
    ) {
      window.localStorage.removeItem(MODEL_PREFERENCE_KEY);
      return null;
    }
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

  const loadProviders = useCallback((forceRefresh = false) => {
    let active = true;
    apiFetch('/api/ai-pair/providers', forceRefresh ? { forceRefresh: true } : undefined)
      .then((data) => {
        if (!active) return;
        const list = (data.providers || [])
          .filter((provider) => provider.key !== 'groq')
          .flatMap((provider) => {
            const models = provider.models || [provider.model];
            return models
              .filter(Boolean)
              .filter((m) => !m.toLowerCase().includes('groq'))
              .map((model) => ({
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
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => loadProviders(true), [loadProviders]);

  useEffect(() => {
    return subscribeRealtimeDomain(['agents', 'workspace'], () => {
      loadProviders(true);
    });
  }, [loadProviders]);

  const selectedKey = value ? `${value.provider}::${value.model}` : '';

  return (
    <div className="tsk-model-select">
      <div className="tsk-delegate-field">
        <label htmlFor={id} className="mb-1.5 block">AI model</label>
        <CustomSelect
          id={id}
          ariaLabel="AI model"
          value={selectedKey}
          disabled={disabled || loading || !options.length}
          placeholder={loading ? 'Loading models…' : !options.length ? 'No AI providers are configured' : 'Select model'}
          options={options.map((option) => ({
            value: `${option.provider}::${option.model}`,
            label: formatModelDisplayName(option.model, option.providerName),
            hint: option.provider,
          }))}
          onChange={(val) => {
            const next = options.find((option) => `${option.provider}::${option.model}` === val);
            if (next) onChange({ provider: next.provider, model: next.model });
          }}
        />
      </div>
      {error ? (
        <p className="tsk-model-select-error">{error}</p>
      ) : (
        <p className="tsk-delegate-hint">{hint || 'The model this run uses. Change it and later runs use the new pick.'}</p>
      )}
    </div>
  );
}
