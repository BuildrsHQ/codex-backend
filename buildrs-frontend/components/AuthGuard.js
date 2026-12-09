import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { io } from 'socket.io-client';
import useAuthStore from '../store/authStore';
import { useAuth } from '../hooks/useAuth';
import { isDemoTourActive, subscriptionApi, SOCKET_URL } from '../lib/api';
import { connectRealtime, disconnectRealtime, dispatchDomainSync } from '../lib/realtimeClient';
import BuildrsMascot from './BuildrsMascot';
import { LiveSignalWave } from './LiveTelemetry';

export default function AuthGuard({ children }) {
  const router = useRouter();
  const [hasHydrated, setHasHydrated] = useState(false);
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);
  const { fetchUser } = useAuth();
  const demoTour = isDemoTourActive();
  const socketRef = useRef(null);
  const subscriptionLoadedForToken = useRef(null);
  const routerRef = useRef(router);
  routerRef.current = router;
  const currentPathname = router.pathname;

  useEffect(() => {
    setHasHydrated(true);
  }, []);

  useEffect(() => {
    if (!hasHydrated) return;
    if (demoTour) return;
    if (!token) {
      routerRef.current.replace('/sign_in');
      return;
    }

    const ensureUserAndRoute = async () => {
      let current = user;
      if (!current) {
        try {
          const data = await fetchUser();
          current = data.user;
        } catch (err) {
          if (err.status === 401) {
            routerRef.current.replace('/sign_in');
          }
          return;
        }
      }

      if (subscriptionLoadedForToken.current !== token) {
        subscriptionLoadedForToken.current = token;
        try {
          const subRes = await subscriptionApi.getCurrent();
          if (subRes.subscription) {
            useAuthStore.getState().setSubscription(subRes.subscription);
          }
        } catch (err) {
          // non-fatal — keep existing subscription
        }
      }

      // Setup happens on the dashboard. Until it is finished, every other
      // signed-in route comes back here. Replacing the current route would
      // retrigger the change and reset scroll, so the dashboard stays put.
      if (current && !current.onboardingCompleted && router.pathname !== '/dashboard') {
        router.replace('/dashboard');
      }
    };

    ensureUserAndRoute();
  }, [hasHydrated, demoTour, token, currentPathname, fetchUser, user]);

  useEffect(() => {
    if (!token || demoTour || typeof window === 'undefined') return undefined;

    connectRealtime();

    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    socketRef.current = socket;

    const handleProfileUpdate = ({ userId, ...profileData }) => {
      const currentUser = useAuthStore.getState().user;
      const currentUserId = String(currentUser?._id || currentUser?.id || currentUser?.userId || '');
      if (!currentUserId || String(userId) !== currentUserId) return;

      const nextUser = { ...currentUser, ...profileData };
      useAuthStore.getState().updateUser(nextUser);
    };

    const handleWorkspaceChange = (payload) => {
      dispatchDomainSync('workspace', payload || {});
      dispatchDomainSync('dashboard', payload || {});
      dispatchDomainSync('projects', payload || {});
    };

    socket.on('profile-updated', handleProfileUpdate);
    socket.on('workspace:change', handleWorkspaceChange);

    return () => {
      socket.off('profile-updated', handleProfileUpdate);
      socket.off('workspace:change', handleWorkspaceChange);
      socketRef.current = null;
      disconnectRealtime();
    };
  }, [demoTour, token]);

  if (!hasHydrated || (!token && !demoTour)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#060a10] text-white gap-4">
        <BuildrsMascot variant="companion" size={64} interactive={false} />
        <div className="flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-[#0b121e] px-4 py-1.5">
          <LiveSignalWave />
          <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#94a3b8]">
            Initializing Workspace
          </span>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
