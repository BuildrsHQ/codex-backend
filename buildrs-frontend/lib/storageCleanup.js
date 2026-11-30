/**
 * Comprehensive client storage cleaner for auth boundaries.
 * Prevents cross-user data leakage when logging out, switching accounts,
 * or when auth sessions expire.
 */
export function purgeUserDataFromClientStorage() {
  if (typeof window === 'undefined') return;
  try {
    const explicitKeys = [
      'authToken',
      'user',
      'subscription',
      'auth-storage',
      'supportAgent',
      'supportAgentToken',
      'currentWorkspaceId',
      'personalFiles',
      'buildrs:seen-notifications',
      'buildrs:notification-read-at',
      'buildrs_figma_updated_at',
      'pastStandups',
      'buildrs:git-repo',
      'buildrs-editor-session-v1',
    ];

    explicitKeys.forEach((k) => {
      try {
        window.localStorage.removeItem(k);
      } catch (_) { /* ignore */ }
    });

    const doomed = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith('buildrs-editor-session') ||
        k.startsWith('pastStandups') ||
        k.startsWith('buildrs:git-repo') ||
        k.startsWith('buildrs:seen-notifications') ||
        k.startsWith('buildrs:notification-read-at')
      ) {
        doomed.push(k);
      }
    }
    doomed.forEach((k) => {
      try {
        window.localStorage.removeItem(k);
      } catch (_) { /* ignore */ }
    });

    try {
      window.sessionStorage.clear();
    } catch (_) { /* ignore */ }
  } catch (_) { /* ignore */ }
}

export default purgeUserDataFromClientStorage;
