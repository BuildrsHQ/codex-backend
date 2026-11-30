import { useEffect, useRef } from 'react';
import { subscribeCollabEvent } from './realtimeClient';

/**
 * Live agent run status. Subscribes to the shared /collab singleton socket
 * so route switches keep one open WebSocket instead of tearing down and
 * reconnecting on every page mount.
 */
export default function useAgentExecutionRealtime(onStatus, onProgress) {
  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  const progressRef = useRef(onProgress);
  progressRef.current = onProgress;

  useEffect(() => {
    const offStatus = subscribeCollabEvent('agent:execution-status', (payload) => {
      if (payload && payload.executionId && payload.status) statusRef.current?.(payload);
    });
    const offProgress = subscribeCollabEvent('agent:progress', (payload) => {
      if (payload && payload.executionId) progressRef.current?.(payload);
    });
    return () => {
      offStatus();
      offProgress();
    };
  }, []);
}
