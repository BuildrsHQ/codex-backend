import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { SOCKET_URL, isDemoTourActive } from './api';

/**
 * Unified realtime listener for Projects and ProjectDetails.
 *
 * Subscribes once to the `/collab` namespace (`agent:<userId>` room) and forwards
 * live backend events across:
 *   - `project:update` (project metadata, provisioning, tasks)
 *   - `deployment:update` (deployment builds, steps, live URLs, failures)
 *   - `agent:execution-status` & `agent:progress` (AI agent runs)
 */
export default function useProjectRealtime({
  onProjectUpdate,
  onDeploymentUpdate,
  onAgentStatus,
  onAgentProgress,
} = {}) {
  const handlersRef = useRef({});
  handlersRef.current = {
    onProjectUpdate,
    onDeploymentUpdate,
    onAgentStatus,
    onAgentProgress,
  };

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
    if (!token || isDemoTourActive()) return undefined;

    const socket = io(`${SOCKET_URL}/collab`, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    const handleProject = (payload) => {
      if (payload) handlersRef.current.onProjectUpdate?.(payload);
    };
    const handleDeployment = (payload) => {
      if (payload && payload.deploymentId) handlersRef.current.onDeploymentUpdate?.(payload);
    };
    const handleAgentStatus = (payload) => {
      if (payload && payload.executionId && payload.status) handlersRef.current.onAgentStatus?.(payload);
    };
    const handleAgentProgress = (payload) => {
      if (payload && payload.executionId) handlersRef.current.onAgentProgress?.(payload);
    };

    socket.on('connect', () => socket.emit('agent:join'));
    socket.on('project:update', handleProject);
    socket.on('deployment:update', handleDeployment);
    socket.on('agent:execution-status', handleAgentStatus);
    socket.on('agent:progress', handleAgentProgress);

    return () => {
      socket.off('project:update', handleProject);
      socket.off('deployment:update', handleDeployment);
      socket.off('agent:execution-status', handleAgentStatus);
      socket.off('agent:progress', handleAgentProgress);
      socket.disconnect();
    };
  }, []);
}
