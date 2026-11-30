/**
 * Real-time client for BuildrsHQ Admin Panel.
 * Connects to the /admin Socket.IO namespace with admin session credentials
 * and dispatches live synchronization events to UI components and pages.
 */
import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { getToken } from './api';

const ADMIN_SYNC_EVENT = 'buildrs-admin:sync';
const ADMIN_NOTIFICATION_EVENT = 'buildrs-admin:notification';

let socketInstance = null;
let currentToken = null;

export function getSocketOrigin() {
  if (process.env.NEXT_PUBLIC_SOCKET_URL) {
    return process.env.NEXT_PUBLIC_SOCKET_URL.replace(/\/+$/, '');
  }
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/+$/, '').replace(/\/api$/i, '');
  }
  if (typeof window !== 'undefined') {
    // If running in development on port 3002, point to Express API on port 3000
    if (window.location.port === '3002') {
      return `${window.location.protocol}//${window.location.hostname}:3000`;
    }
    return window.location.origin;
  }
  return 'http://127.0.0.1:3000';
}

/**
 * Get or initialize the admin Socket.IO connection.
 */
export function getAdminSocket() {
  if (typeof window === 'undefined') return null;

  const token = getToken();
  if (!token) {
    disconnectAdminRealtime();
    return null;
  }

  // If token changed, tear down old socket
  if (socketInstance && currentToken !== token) {
    disconnectAdminRealtime();
  }

  if (socketInstance) {
    if (socketInstance.disconnected) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  currentToken = token;
  const origin = getSocketOrigin();

  socketInstance = io(`${origin}/admin`, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
  });

  socketInstance.on('connect', () => {
    // Admin realtime channel connected
  });

  socketInstance.on('connect_error', (err) => {
    // Graceful reconnect handled by socket.io
  });

  socketInstance.on('admin:sync', (data) => {
    if (!data) return;
    try {
      window.dispatchEvent(
        new CustomEvent(ADMIN_SYNC_EVENT, {
          detail: {
            domain: data.domain,
            payload: data.payload || {},
            at: data.at || Date.now(),
          },
        })
      );
    } catch {
      // Ignored if window not available
    }
  });

  socketInstance.on('admin:notification', (notification) => {
    if (!notification) return;
    try {
      window.dispatchEvent(
        new CustomEvent(ADMIN_NOTIFICATION_EVENT, { detail: notification })
      );
      // Also notify Shell / Header notification counter
      window.dispatchEvent(new Event('admin:notifications-changed'));
    } catch {
      // Ignored if window not available
    }
  });

  return socketInstance;
}

/**
 * Disconnect and destroy the current admin realtime socket.
 */
export function disconnectAdminRealtime() {
  if (socketInstance) {
    try {
      socketInstance.removeAllListeners();
      socketInstance.disconnect();
    } catch {
      // Ignore cleanup error
    }
    socketInstance = null;
  }
  currentToken = null;
}

/**
 * Subscribe to sync events for specific domains.
 * @param {string|string[]} domains - Single domain ('users'), array (['users', 'overview']), or '*'
 * @param {Function} callback - Callback invoked on match
 * @returns {Function} Unsubscribe function
 */
export function subscribeAdminSync(domains, callback) {
  if (typeof window === 'undefined' || !callback) return () => {};

  // Ensure socket is initiated if token exists
  getAdminSocket();

  const domainList = Array.isArray(domains) ? domains : [domains];
  const matchAll = domainList.includes('*');

  let debounceTimer = null;
  const handler = (event) => {
    const detail = event.detail;
    if (!detail) return;
    const { domain, payload, at } = detail;

    if (matchAll || domainList.includes(domain)) {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        try {
          callback({ domain, payload, at });
        } catch (err) {
          console.error('[adminRealtime] callback error:', err);
        }
      }, 150);
    }
  };

  window.addEventListener(ADMIN_SYNC_EVENT, handler);
  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    window.removeEventListener(ADMIN_SYNC_EVENT, handler);
  };
}

/**
 * Subscribe to live admin notification events.
 * @param {Function} callback
 * @returns {Function} Unsubscribe function
 */
export function subscribeAdminNotifications(callback) {
  if (typeof window === 'undefined' || !callback) return () => {};
  getAdminSocket();

  const handler = (event) => {
    if (event.detail) callback(event.detail);
  };

  window.addEventListener(ADMIN_NOTIFICATION_EVENT, handler);
  return () => window.removeEventListener(ADMIN_NOTIFICATION_EVENT, handler);
}

/**
 * React hook to synchronize a view with real-time platform changes.
 * @param {string|string[]} domains - Domain or domains to listen for (e.g. 'users', ['finance', 'billing'])
 * @param {Function} onSync - Callback (e.g. `() => reload()`)
 * @param {Array} deps - Dependency list for the hook
 */
export function useAdminRealtime(domains, onSync, deps = []) {
  const callbackRef = useRef(onSync);
  callbackRef.current = onSync;

  useEffect(() => {
    const domainsKey = Array.isArray(domains) ? domains.join(',') : domains;
    const unsubscribe = subscribeAdminSync(domains, (syncData) => {
      if (callbackRef.current) {
        callbackRef.current(syncData);
      }
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        const socket = getAdminSocket();
        if (socket && socket.disconnected) {
          socket.connect();
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Array.isArray(domains) ? domains.join(',') : domains, ...deps]);
}

/**
 * React hook to listen for live incoming notifications.
 * @param {Function} onNotification
 */
export function useAdminNotifications(onNotification) {
  const callbackRef = useRef(onNotification);
  callbackRef.current = onNotification;

  useEffect(() => {
    const unsubscribe = subscribeAdminNotifications((notification) => {
      if (callbackRef.current) {
        callbackRef.current(notification);
      }
    });
    return unsubscribe;
  }, []);
}
