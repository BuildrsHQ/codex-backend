import { useEffect, useRef } from 'react';
import { subscribeCollabEvent } from './realtimeClient';

/**
 * Live deployment events via the shared /collab singleton socket.
 */
export default function useDeploymentRealtime(onUpdate) {
  const callbackRef = useRef(onUpdate);
  callbackRef.current = onUpdate;

  useEffect(() => {
    return subscribeCollabEvent('deployment:update', (payload) => {
      if (payload && payload.deploymentId) callbackRef.current?.(payload);
    });
  }, []);
}

/**
 * Merge a realtime patch into a deployment-shaped object. Keeps list items
 * small (logs are only applied when `buildLogs` is explicitly supplied or a
 * chunk arrives) and appends streamed log chunks in order.
 */
export function applyDeploymentPatch(current, update) {
  if (!current) return current;
  const patch = update?.deployment || {};
  const next = { ...current, ...patch };
  if (patch.selfHeal && typeof patch.selfHeal === 'object') {
    next.selfHeal = { ...(current.selfHeal || {}), ...patch.selfHeal };
  }
  if (typeof update?.buildLogs === 'string') {
    next.buildLogs = update.buildLogs;
  } else if (typeof update?.logChunk === 'string') {
    next.buildLogs = `${next.buildLogs || ''}${update.logChunk}`;
  }
  if (typeof update?.runtimeLogs === 'string') {
    next.runtimeLogs = update.runtimeLogs;
  }
  return next;
}
