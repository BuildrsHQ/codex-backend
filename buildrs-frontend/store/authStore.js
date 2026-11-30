import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { clearApiCache } from '../lib/api';
import { purgeUserDataFromClientStorage } from '../lib/storageCleanup';

function readStoredJson(key, fallback = null) {
  if (typeof window === 'undefined') return fallback;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null');
    return parsed ?? fallback;
  } catch {
    // Corrupted localStorage must not take the whole app down on boot.
    localStorage.removeItem(key);
    return fallback;
  }
}

const useAuthStore = create(
  persist(
    (set, get) => ({
      token: typeof window !== 'undefined' ? localStorage.getItem('authToken') : null,
      user: readStoredJson('user'),
      subscription: readStoredJson('subscription'),
      isLoading: false,
      error: null,

      setAuth: (token, user) => {
        // Never persist a nullish token: setItem would store the literal
        // string "null" and rehydrate a broken session on reload.
        if (!token) {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('authToken');
            localStorage.removeItem('auth-storage');
          }
          set({ token: null, user: user || null, subscription: null, error: null });
          return;
        }
        const current = get();
        const curId = current.user?._id || current.user?.id;
        const newId = user?._id || user?.id;
        if (curId && newId && String(curId) !== String(newId)) {
          clearApiCache();
          purgeUserDataFromClientStorage();
        }
        const subscription = user && Object.prototype.hasOwnProperty.call(user, 'subscription')
          ? user.subscription
          : token === current.token ? current.subscription : null;
        if (typeof window !== 'undefined') {
          localStorage.setItem('authToken', token);
          localStorage.setItem('user', JSON.stringify(user));
          if (subscription) localStorage.setItem('subscription', JSON.stringify(subscription));
          else localStorage.removeItem('subscription');
        }
        set({ token, user, subscription, error: null });
      },

      updateUser: (userPatch) => {
        const current = get().user;
        const nextUser = current ? { ...current, ...userPatch } : userPatch;
        if (typeof window !== 'undefined') {
          localStorage.setItem('user', JSON.stringify(nextUser));
        }
        set({ user: nextUser });
      },

      setSubscription: (subscription) => {
        if (typeof window !== 'undefined') {
          localStorage.setItem('subscription', JSON.stringify(subscription));
        }
        set({ subscription });
      },

      clearAuth: () => {
        if (typeof window !== 'undefined') {
          clearApiCache();
          purgeUserDataFromClientStorage();
        }
        set({ token: null, user: null, subscription: null, error: null });
        if (typeof window !== 'undefined') {
          localStorage.removeItem('auth-storage');
        }
      },

      setLoading: (isLoading) => set({ isLoading }),
      setError: (error) => set({ error }),
    }),
    {
      name: 'auth-storage',
      partialize: (state) => ({
        token: state.token,
        user: state.user,
        subscription: state.subscription,
      }),
    }
  )
);

export default useAuthStore;
