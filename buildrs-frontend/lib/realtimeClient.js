import { io } from 'socket.io-client';
import { SOCKET_URL, invalidateApiCache, isDemoTourActive } from './api';

const DISCONNECT_GRACE_MS = 3000;
const DOMAIN_EVENT = 'buildrs:domain-sync';

let collabSocket = null;
let collabToken = null;
let disconnectTimer = null;
let activeUsers = 0;

const eventListeners = new Map();
const domainTimers = new Map();

function ensureListenersMap(eventName) {
  let set = eventListeners.get(eventName);
  if (!set) {
    set = new Set();
    eventListeners.set(eventName, set);
  }
  return set;
}

export function dispatchDomainSync(domain, payload = {}) {
  if (typeof window === 'undefined' || !domain) return;
  try {
    window.dispatchEvent(
      new CustomEvent(DOMAIN_EVENT, {
        detail: { domain, scope: domain, payload, at: Date.now() },
      })
    );
  } catch {
    // Non-DOM or restricted environments can ignore custom events.
  }
}

export const broadcastDomainSync = dispatchDomainSync;

function dispatchCollabEvent(eventName, payload) {
  const set = eventListeners.get(eventName);
  if (set && set.size > 0) {
    for (const handler of Array.from(set)) {
      try {
        handler(payload);
      } catch (err) {
        console.error(`[realtime] handler error on ${eventName}:`, err?.message || err);
      }
    }
  }
}

function handleServerCacheAndDomain(eventName, payload) {
  if (eventName === 'project:update') {
    const type = String(payload?.type || '').toLowerCase();
    if (type.startsWith('integration:')) {
      invalidateApiCache('/api/integrations');
      invalidateApiCache('/api/figma');
      invalidateApiCache('/api/dashboard');
      dispatchDomainSync('integrations', payload);
      dispatchDomainSync('dashboard', payload);
      return;
    }
    if (type.startsWith('mcp:')) {
      invalidateApiCache('/api/mcp');
      invalidateApiCache('/api/dashboard');
      dispatchDomainSync('mcp', payload);
      dispatchDomainSync('dashboard', payload);
      return;
    }
    if (type.startsWith('workspace:') || type.startsWith('team:') || type.startsWith('company:')) {
      invalidateApiCache('/api/company');
      invalidateApiCache('/api/audit-logs');
      invalidateApiCache('/api/ai-context');
      invalidateApiCache('/api/dashboard');
      dispatchDomainSync('workspace', payload);
      dispatchDomainSync('teams', payload);
      dispatchDomainSync('audit', payload);
      dispatchDomainSync('dashboard', payload);
      return;
    }
    if (type.startsWith('meeting:') || type.startsWith('standup:')) {
      invalidateApiCache('/api/meetings');
      invalidateApiCache('/api/standup');
      invalidateApiCache('/api/dashboard');
      dispatchDomainSync('meetings', payload);
      dispatchDomainSync('standup', payload);
      dispatchDomainSync('dashboard', payload);
      return;
    }
    if (type.startsWith('billing:') || type.startsWith('subscription:')) {
      invalidateApiCache('/api/v1/billing');
      invalidateApiCache('/api/subscription');
      invalidateApiCache('/api/paystack-billing');
      invalidateApiCache('/api/dashboard');
      dispatchDomainSync('billing', payload);
      dispatchDomainSync('subscription', payload);
      dispatchDomainSync('dashboard', payload);
      return;
    }
    if (type.startsWith('debug-room:') || type.startsWith('room:')) {
      invalidateApiCache('/api/debug-rooms');
      invalidateApiCache('/api/v1/rooms');
      invalidateApiCache('/api/dashboard');
      dispatchDomainSync('debug-rooms', payload);
      dispatchDomainSync('dashboard', payload);
      return;
    }
    if (type.startsWith('support:') || type.startsWith('ticket:')) {
      invalidateApiCache('/api/support');
      invalidateApiCache('/api/notifications');
      invalidateApiCache('/api/dashboard');
      dispatchDomainSync('support', payload);
      dispatchDomainSync('notifications', payload);
      dispatchDomainSync('dashboard', payload);
      return;
    }
    invalidateApiCache('/api/projects');
    invalidateApiCache('/api/dashboard');
    invalidateApiCache('/api/v1/specs');
    dispatchDomainSync('projects', payload);
    if (payload?.taskId || type.includes('task')) {
      dispatchDomainSync('tasks', payload);
    }
    if (type.includes('spec')) {
      dispatchDomainSync('specs', payload);
    }
    dispatchDomainSync('dashboard', payload);
    return;
  }

  if (eventName === 'deployment:update') {
    invalidateApiCache('/api/deployments');
    invalidateApiCache('/api/projects');
    invalidateApiCache('/api/dashboard');
    dispatchDomainSync('deployments', payload);
    dispatchDomainSync('projects', payload);
    dispatchDomainSync('dashboard', payload);
    return;
  }

  if (eventName === 'workspace:change') {
    invalidateApiCache('/api/company');
    invalidateApiCache('/api/audit-logs');
    invalidateApiCache('/api/projects');
    invalidateApiCache('/api/dashboard');
    dispatchDomainSync('workspace', payload);
    dispatchDomainSync('teams', payload);
    dispatchDomainSync('audit', payload);
    dispatchDomainSync('projects', payload);
    dispatchDomainSync('dashboard', payload);
    return;
  }

  if (eventName === 'agent:execution-status') {
    if (payload?.startedFrom !== 'deployment-self-heal') {
      invalidateApiCache('/api/v1/agent');
      dispatchDomainSync('agents', payload);
    }
    invalidateApiCache('/api/projects');
    invalidateApiCache('/api/dashboard');
    dispatchDomainSync('tasks', payload);
    dispatchDomainSync('projects', payload);
    dispatchDomainSync('dashboard', payload);
    return;
  }

  if (eventName === 'agent:progress') {
    // Ephemeral token/character streams fire at ~8-10Hz while generating; avoid
    // triggering heavy GET refreshes or cache wipes on every single delta.
    if (payload && !payload.ephemeral) {
      invalidateApiCache('/api/v1/agent');
      dispatchDomainSync('dashboard', payload);
    }
  }
}

function attachSocketHandlers(socket) {
  socket.on('connect', () => {
    socket.emit('agent:join');
    dispatchCollabEvent('connect', { connected: true });
  });

  const watchedEvents = [
    'project:update',
    'workspace:change',
    'deployment:update',
    'agent:execution-status',
    'agent:progress',
    'agent:status',
    'agent:subagent:spawned',
    'agent:subagent:progress',
    'agent:subagent:complete',
    'agent:subagent:error',
  ];

  for (const eventName of watchedEvents) {
    socket.on(eventName, (payload) => {
      handleServerCacheAndDomain(eventName, payload);
      dispatchCollabEvent(eventName, payload);
    });
  }
}

export function getRealtimeSocket() {
  if (typeof window === 'undefined' || isDemoTourActive()) return null;
  const token = localStorage.getItem('authToken');
  if (!token) return null;

  if (disconnectTimer) {
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
  }

  if (collabSocket && collabToken === token) {
    if (!collabSocket.connected) collabSocket.connect();
    return collabSocket;
  }

  if (collabSocket) {
    collabSocket.removeAllListeners();
    collabSocket.disconnect();
    collabSocket = null;
  }

  collabToken = token;
  collabSocket = io(`${SOCKET_URL}/collab`, {
    auth: { token },
    transports: ['websocket', 'polling'],
  });
  attachSocketHandlers(collabSocket);
  return collabSocket;
}

export function connectRealtime() {
  activeUsers += 1;
  return getRealtimeSocket();
}

export function disconnectRealtime({ immediate = false } = {}) {
  activeUsers = Math.max(0, activeUsers - 1);
  if (!collabSocket) return;
  if (!immediate && activeUsers > 0) return;

  const tearDown = () => {
    if (activeUsers > 0 && !immediate) return;
    if (collabSocket) {
      collabSocket.removeAllListeners();
      collabSocket.disconnect();
      collabSocket = null;
      collabToken = null;
    }
  };

  if (immediate) {
    if (disconnectTimer) {
      clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }
    tearDown();
  } else if (!disconnectTimer) {
    disconnectTimer = setTimeout(() => {
      disconnectTimer = null;
      tearDown();
    }, DISCONNECT_GRACE_MS);
  }
}

export function subscribeCollabEvent(eventName, handler) {
  if (typeof window === 'undefined' || typeof handler !== 'function') return () => {};
  activeUsers += 1;
  getRealtimeSocket();
  const set = ensureListenersMap(eventName);
  set.add(handler);
  return () => {
    set.delete(handler);
    disconnectRealtime();
  };
}

function matchesDomain(targetDomains, incomingDomain) {
  if (!incomingDomain) return false;
  if (targetDomains.includes('*')) return true;
  if (targetDomains.includes(incomingDomain)) return true;
  const normalized = String(incomingDomain).toLowerCase();
  return targetDomains.some((d) => {
    const key = String(d).toLowerCase();
    return normalized === key
      || normalized.includes(key)
      || (key === 'projects' && (normalized.startsWith('/api/projects') || normalized.includes('project')))
      || (key === 'tasks' && (normalized.startsWith('/api/projects') || normalized.includes('task')))
      || (key === 'deployments' && (normalized.startsWith('/api/deployments') || normalized.includes('deploy')))
      || (key === 'agents' && (normalized.startsWith('/api/v1/agent') || normalized.includes('agent')))
      || (key === 'specs' && (normalized.startsWith('/api/v1/specs') || normalized.includes('spec')))
      || (key === 'dashboard' && (normalized.startsWith('/api/dashboard') || normalized.includes('dash') || normalized.startsWith('/api/projects') || normalized.startsWith('/api/deployments') || normalized.startsWith('/api/v1/agent')))
      || (key === 'teams' && (normalized.startsWith('/api/company') || normalized.includes('team') || normalized.includes('member') || normalized.includes('invitation')))
      || (key === 'workspace' && (normalized.startsWith('/api/company') || normalized.includes('workspace')))
      || (key === 'debug-rooms' && (normalized.startsWith('/api/debug-rooms') || normalized.startsWith('/api/v1/rooms') || normalized.includes('room')))
      || (key === 'integrations' && (normalized.startsWith('/api/integrations') || normalized.startsWith('/api/figma') || normalized.startsWith('/api/github') || normalized.includes('integration')))
      || (key === 'billing' && (normalized.startsWith('/api/v1/billing') || normalized.startsWith('/api/subscription') || normalized.startsWith('/api/paystack-billing') || normalized.includes('billing') || normalized.includes('subscription')))
      || (key === 'notifications' && (normalized.startsWith('/api/notifications') || normalized.includes('notification')))
      || (key === 'audit' && (normalized.startsWith('/api/audit-logs') || normalized.includes('audit')))
      || (key === 'mcp' && (normalized.startsWith('/api/mcp') || normalized.includes('mcp')))
      || (key === 'meetings' && (normalized.startsWith('/api/meetings') || normalized.includes('meeting')))
      || (key === 'standup' && (normalized.startsWith('/api/standup') || normalized.includes('standup')));
  });
}

/**
 * Subscribe any page or hook to instant cross-cutting domain updates triggered
 * either by WebSocket server pushes or local REST mutations anywhere in the app.
 */
export function subscribeRealtimeDomain(domains, handler, { debounceMs = 120 } = {}) {
  if (typeof window === 'undefined' || typeof handler !== 'function') return () => {};
  const domainList = Array.isArray(domains) ? domains : [domains];
  activeUsers += 1;
  getRealtimeSocket();

  const key = `${domainList.join(',')}:${Math.random().toString(36).slice(2, 8)}`;
  const onEvent = (event) => {
    const detail = event?.detail || {};
    const incoming = detail.domain || detail.scope || detail.path || '';
    if (!matchesDomain(domainList, incoming)) return;
    if (debounceMs <= 0) {
      handler(detail);
      return;
    }
    const existing = domainTimers.get(key);
    if (existing) clearTimeout(existing);
    domainTimers.set(
      key,
      setTimeout(() => {
        domainTimers.delete(key);
        handler(detail);
      }, debounceMs)
    );
  };

  window.addEventListener(DOMAIN_EVENT, onEvent);
  return () => {
    window.removeEventListener(DOMAIN_EVENT, onEvent);
    const existing = domainTimers.get(key);
    if (existing) {
      clearTimeout(existing);
      domainTimers.delete(key);
    }
    disconnectRealtime();
  };
}
