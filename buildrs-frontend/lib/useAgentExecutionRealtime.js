import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { SOCKET_URL, isDemoTourActive } from './api';

/**
 * Live agent run status. The backend emits `agent:execution-status` on every
 * status change (queued, running, awaiting review, merged, ...) to the user's
 * room on /collab. Polling stays as a fallback for missed events.
 */
export default function useAgentExecutionRealtime(onStatus) {
  const callbackRef = useRef(onStatus);
  callbackRef.current = onStatus;

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
    if (!token || isDemoTourActive()) return undefined;

    const socket = io(`${SOCKET_URL}/collab`, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    const handle = (payload) => {
      if (payload && payload.executionId && payload.status) callbackRef.current?.(payload);
    };

    // Room membership is not restored across transport reconnects.
    socket.on('connect', () => socket.emit('agent:join'));
    socket.on('agent:execution-status', handle);

    return () => {
      socket.off('agent:execution-status', handle);
      socket.disconnect();
    };
  }, []);
}
