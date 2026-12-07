export function getApiBaseUrl() {
  const envBase = process.env.NEXT_PUBLIC_API_URL || 'https://api.buildrshq.dev';
  return envBase.replace(/\/+$/, '').replace(/\/api$/, '');
}

function initialsFor(name) {
  const clean = String(name || 'User').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function getFallbackAvatarDataUrl(fallbackName = 'User') {
  const initials = initialsFor(fallbackName).replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="96" y2="96" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#142338"/><stop offset="100%" stop-color="#0b1320"/></linearGradient></defs><rect width="96" height="96" rx="48" fill="url(#g)"/><circle cx="48" cy="48" r="46" fill="none" stroke="#12dce5" stroke-opacity="0.35" stroke-width="2"/><text x="50%" y="53%" dominant-baseline="middle" text-anchor="middle" fill="#e6f7fa" font-family="Inter,system-ui,-apple-system,sans-serif" font-size="34" font-weight="700" letter-spacing="1">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function handleAvatarError(fallbackName = 'User') {
  return (e) => {
    const img = e?.currentTarget;
    if (!img) return;
    img.onerror = null;
    img.src = getFallbackAvatarDataUrl(fallbackName);
  };
}

export function getAvatarUrl(user, fallbackName) {
  const name = fallbackName || user?.fullName || user?.name || 'User';
  const base = getApiBaseUrl();
  const profilePicture = user?.profilePicture || user?.avatar || '';

  if (
    !profilePicture
    || typeof profilePicture !== 'string'
    || profilePicture === 'null'
    || profilePicture === 'undefined'
    || profilePicture === 'false'
    || profilePicture === '[object Object]'
  ) {
    return getFallbackAvatarDataUrl(name);
  }

  const trimmed = profilePicture.trim();
  if (!trimmed) {
    return getFallbackAvatarDataUrl(name);
  }

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }

  let normalizedPicture = trimmed;
  if (normalizedPicture.startsWith('uploads/')) {
    normalizedPicture = `/${normalizedPicture}`;
  }
  if (!normalizedPicture.startsWith('/')) {
    normalizedPicture = `/${normalizedPicture}`;
  }

  if (normalizedPicture.startsWith('/uploads/')) {
    return `${base}${normalizedPicture}`;
  }

  if (normalizedPicture.startsWith('/api/uploads/')) {
    return `${base}${normalizedPicture.replace(/^\/api/, '')}`;
  }

  return normalizedPicture.startsWith('/') ? `${base}${normalizedPicture}` : `${base}/${normalizedPicture}`;
}

export function normalizeUserId(user) {
  return String(user?._id || user?.id || user?.userId || '');
}
