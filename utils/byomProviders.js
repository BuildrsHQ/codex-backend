const User = require('../models/User');
const { encryptSecret, decryptSecret } = require('./secretCrypto');

const PROVIDER_DISPLAY_NAMES = {
  anthropic: 'Anthropic (BYOM)',
  openrouter: 'OpenRouter (BYOM)',
  openai: 'OpenAI (BYOM)',
  grok: 'Grok (BYOM)',
  gemini: 'Google Gemini (BYOM)',
  custom: 'Custom OpenAI (BYOM)',
  ollama: 'Ollama (BYOM)',
  'lm-studio': 'LM Studio (BYOM)',
  tunnel: 'Local Tunnel (BYOM)',
};

const LOCAL_PROVIDERS = new Set(['ollama', 'lm-studio', 'tunnel']);

function sanitizeStringList(list, max = 30) {
  if (!Array.isArray(list)) return [];
  return [...new Set(
    list
      .filter((item) => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item.length <= 160)
  )].slice(0, max);
}

function normalizeEntry(raw = {}) {
  const provider = String(raw.provider || raw.id || '').trim().toLowerCase();
  if (!provider) return null;
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const endpoint = typeof raw.endpoint === 'string' ? raw.endpoint.trim().slice(0, 300) : '';
  const models = sanitizeStringList(raw.models || raw.fetchedModels);
  const customModels = sanitizeStringList(raw.customModels);
  if (!apiKey && !endpoint && !models.length && !customModels.length) return null;
  return {
    provider,
    apiKeyEncrypted: apiKey ? encryptSecret(apiKey) : undefined,
    endpoint: endpoint || undefined,
    models,
    customModels,
    connectedAt: new Date(),
  };
}

function mergeProviderIntoList(list, entry) {
  const next = Array.isArray(list) ? [...list] : [];
  const idx = next.findIndex((item) => item && item.provider === entry.provider);
  if (idx >= 0) {
    const existing = next[idx];
    next[idx] = {
      provider: entry.provider,
      apiKeyEncrypted: entry.apiKeyEncrypted || existing.apiKeyEncrypted,
      endpoint: entry.endpoint || existing.endpoint,
      models: entry.models.length ? entry.models : (existing.models || []),
      customModels: entry.customModels.length ? entry.customModels : (existing.customModels || []),
      connectedAt: new Date(),
    };
  } else {
    next.push(entry);
  }
  return next;
}

async function upsertUserByomProvider(userId, raw) {
  const entry = normalizeEntry(raw);
  if (!userId || !entry) return null;
  const user = await User.findById(userId).select('byomProviders');
  if (!user) return null;
  user.byomProviders = mergeProviderIntoList(user.byomProviders, entry);
  await user.save();
  return user.byomProviders;
}

function saveUserByomProviders(user, rawList) {
  if (!user || !Array.isArray(rawList)) return;
  let current = Array.isArray(user.byomProviders) ? [...user.byomProviders] : [];
  for (const raw of rawList) {
    const entry = normalizeEntry(raw);
    if (entry) current = mergeProviderIntoList(current, entry);
  }
  user.byomProviders = current;
}

async function getUserByomProviders(userId) {
  if (!userId) return [];
  try {
    const user = await User.findById(userId).select('byomProviders').lean();
    const list = Array.isArray(user?.byomProviders) ? user.byomProviders : [];
    return list
      .map((item) => {
        const models = [...new Set([...(item.customModels || []), ...(item.models || [])])].filter(Boolean);
        if (!models.length) return null;
        const isLocal = LOCAL_PROVIDERS.has(item.provider);
        return {
          key: item.provider,
          name: PROVIDER_DISPLAY_NAMES[item.provider] || `${item.provider} (BYOM)`,
          type: isLocal ? 'local' : 'cloud',
          byom: true,
          model: models[0],
          models,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function getUserByomCredentials(userId, providerKey) {
  if (!userId || !providerKey) return null;
  try {
    const user = await User.findById(userId).select('byomProviders').lean();
    const entry = (user?.byomProviders || []).find((item) => item.provider === providerKey);
    if (!entry) return null;
    return {
      provider: entry.provider,
      apiKey: entry.apiKeyEncrypted ? decryptSecret(entry.apiKeyEncrypted) : '',
      endpoint: entry.endpoint || '',
      models: [...new Set([...(entry.customModels || []), ...(entry.models || [])])],
    };
  } catch {
    return null;
  }
}

module.exports = {
  upsertUserByomProvider,
  saveUserByomProviders,
  getUserByomProviders,
  getUserByomCredentials,
};
