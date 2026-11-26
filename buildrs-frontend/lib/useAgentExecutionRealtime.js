import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { SOCKET_URL, isDemoTourActive } from './api';

/**
 * Live agent run status. The backend emits `agent:execution-status` on every
 * status change (queued, running, awaiting review, merged, ...) and
 * `agent:progress` as the worker steps through phases, to the user's room on
 * /collab. Polling stays as a fallback for missed events.
 */
export default function useAgentExecutionRealtime(onStatus, onProgress) {
  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  const progressRef = useRef(onProgress);
  progressRef.current = onProgress;

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
    if (!token || isDemoTourActive()) return undefined;

    const socket = io(`${SOCKET_URL}/collab`, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    const handleStatus = (payload) => {
      if (payload && payload.executionId && payload.status) statusRef.current?.(payload);
    };
    const handleProgress = (payload) => {
      if (payload && payload.executionId) progressRef.current?.(payload);
    };

    // Room membership is not restored across transport reconnects.
    socket.on('connect', () => socket.emit('agent:join'));
    socket.on('agent:execution-status', handleStatus);
    socket.on('agent:progress', handleProgress);

    return () => {
      socket.off('agent:execution-status', handleStatus);
      socket.off('agent:progress', handleProgress);
      socket.disconnect();
    };
  }, []);
}
