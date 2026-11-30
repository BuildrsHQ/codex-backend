import { useEffect, useRef } from 'react';
import { subscribeCollabEvent } from './realtimeClient';

/**
 * Unified realtime listener for Projects and ProjectDetails.
 * Reuses the app-wide persistent /collab WebSocket singleton so navigation
 * stays instant with zero reconnection delay.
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
    const offProject = subscribeCollabEvent('project:update', (payload) => {
      if (payload) handlersRef.current.onProjectUpdate?.(payload);
    });
    const offDeploy = subscribeCollabEvent('deployment:update', (payload) => {
      if (payload && payload.deploymentId) handlersRef.current.onDeploymentUpdate?.(payload);
    });
    const offAgentStatus = subscribeCollabEvent('agent:execution-status', (payload) => {
      if (payload && payload.executionId && payload.status) handlersRef.current.onAgentStatus?.(payload);
    });
    const offAgentProgress = subscribeCollabEvent('agent:progress', (payload) => {
      if (payload && payload.executionId) handlersRef.current.onAgentProgress?.(payload);
    });
    return () => {
      offProject();
      offDeploy();
      offAgentStatus();
      offAgentProgress();
    };
  }, []);
}
