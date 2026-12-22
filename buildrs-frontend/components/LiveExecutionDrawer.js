import { useEffect, useRef, useState } from 'react';
import { X, Terminal, CheckCircle, Loader2, AlertTriangle, FileDiff, Brain } from 'lucide-react';
import { useXterm } from '../hooks/useXterm';
import { SOCKET_URL } from '../lib/api';
import { normalizeProgress } from '../lib/agentProgress';
import { ReasoningPanel } from './AgentReasoning';
import { LiveSignalWave } from './LiveTelemetry';

let io;
if (typeof window !== 'undefined') {
  io = require('socket.io-client').io;
}

export default function LiveExecutionDrawer({ taskId, isOpen, onClose, executionId }) {
  const [logs, setLogs] = useState([]);
  const [steps, setSteps] = useState([]);
  const [diffs, setDiffs] = useState([]);
  const [validationStatus, setValidationStatus] = useState(null);
  const [activeTab, setActiveTab] = useState('terminal'); // terminal, reasoning, diff, validation

  const terminalContainerRef = useRef(null);
  const diffContainerRef = useRef(null);
  const { terminal, write, writeln, clear, resize } = useXterm('terminal-container');

  useEffect(() => {
    if (!isOpen || !executionId || typeof window === 'undefined' || !io) return;

    const socket = io(`${SOCKET_URL}/agent`, {
      auth: { token: localStorage.getItem('authToken') },
      path: '/socket.io',
    });

    socket.on('connect', () => {
      socket.emit('agent:delegate', { executionId, taskId });
    });

    socket.on('agent:execution-complete', (data) => {
      setValidationStatus(data.result);
      setDiffs(data.result?.codeBlocks || []);
      setSteps((prev) => [
        ...prev,
        normalizeProgress({ type: 'done', success: data.result?.success !== false, summary: data.result?.summary }),
      ]);
    });

    socket.on('agent:progress', (data) => {
      const step = normalizeProgress(data);
      if (!step.label) return;
      writeln(step.phase ? `[${step.phase}] ${step.label}` : step.label);
      setSteps((prev) => [...prev, step]);
      setLogs((prev) => [...prev, { at: step.at, message: step.label }]);
    });

    socket.on('agent:cancelled', () => {
      writeln('Execution cancelled by user');
      setValidationStatus({ success: false, message: 'Cancelled' });
      setSteps((prev) => [...prev, normalizeProgress({ type: 'done', success: false, summary: { stopReason: 'Cancelled by user' } })]);
    });

    socket.on('agent:execution-error', (data) => {
      writeln(`Error: ${data.error}`);
      setValidationStatus({ success: false, error: data.error });
      setSteps((prev) => [...prev, normalizeProgress({ type: 'done', success: false, summary: { stopReason: data.error || 'Execution failed' } })]);
    });

    socket.on('agent:approved', (data) => {
      writeln(
        data?.autoDeploy?.triggered && data?.autoDeploy?.subdomain
          ? `Changes approved and merged — auto-deploying ${data.autoDeploy.subdomain}.buildrshq.dev`
          : 'Changes approved and merged'
      );
      setValidationStatus({
        success: true,
        message: data?.autoDeploy?.triggered ? 'Merged & Auto-Deploying' : 'Merged',
      });
    });

    socket.on('agent:rejected', (data) => {
      writeln('Changes rejected and rolled back');
      setValidationStatus({ success: false, message: 'Rejected' });
    });

    socket.on('agent:spec-verification', (data) => {
      setValidationStatus(data);
      if (data.passed) {
        writeln('✅ All spec assertions passed');
      } else {
        writeln(`❌ ${data.failedAssertions} assertions failed`);
      }
      setSteps((prev) => [
        ...prev,
        normalizeProgress({ type: 'result', success: Boolean(data.passed), result: { message: data.passed ? 'All spec assertions passed' : `${data.failedAssertions} assertion(s) failed` } }),
      ]);
    });

    return () => {
      socket.disconnect();
    };
  }, [isOpen, executionId, taskId]);

  const tabs = [
    { id: 'terminal', label: 'Terminal', icon: Terminal },
    { id: 'reasoning', label: 'Reasoning', icon: Brain },
    { id: 'diff', label: 'Diff', icon: FileDiff },
    { id: 'validation', label: 'Validation', icon: CheckCircle },
  ];

  return (
    <div className={`fixed right-0 top-0 h-full w-full max-w-lg bg-[#1d263b] border-l border-figma-border-strong shadow-2xl z-[9999] transform transition-transform duration-300 ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}>
      <div className="flex items-center justify-between p-4 border-b border-figma-border-strong">
        <div className="flex items-center gap-2.5">
          <LiveSignalWave className="w-5 h-5" />
          <h3 className="text-lg font-bold text-[#dee2f6]">Live Execution</h3>
          <span className="rounded-md border border-[#12dce5]/30 bg-[#12dce5]/10 px-2 py-0.5 font-mono text-[11px] text-[#12dce5]">
            {taskId}
          </span>
        </div>
        <button onClick={onClose} className="text-figma-text-ghost hover:text-figma-text-alt">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex border-b border-figma-border-strong">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-1 px-4 py-2 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === tab.id
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-figma-text-faint hover:text-figma-text-alt'
            }`}
          >
            <tab.icon className="w-3 h-3" />
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-hidden" style={{ height: 'calc(100% - 120px)' }}>
        {activeTab === 'terminal' && (
          <div ref={terminalContainerRef} className="w-full h-full bg-[#121821]">
            <div id="terminal-container" className="w-full h-full" />
          </div>
        )}

        {activeTab === 'reasoning' && (
          <div className="w-full h-full bg-[#121821] p-4 overflow-auto">
            <p className="mb-3 text-[10px] uppercase tracking-[0.14em] text-figma-text-faint">
              {steps.length} step{steps.length === 1 ? '' : 's'} recorded
            </p>
            <ReasoningPanel steps={steps} />
          </div>
        )}

        {activeTab === 'diff' && (
          <div ref={diffContainerRef} className="w-full h-full bg-[#121821] p-4 overflow-auto">
            {diffs.length === 0 ? (
              <div className="text-figma-text-faint text-sm text-center py-8">No diffs yet. Agent is executing...</div>
            ) : (
              diffs.map((diff, i) => (
                <div key={i} className="mb-4">
                  <div className="text-xs text-[#9aaeba] mb-2 font-mono">{diff.language}</div>
                  <pre className="text-xs text-[#dee2f6] bg-[#161d29] p-3 rounded overflow-x-auto">
                    {diff.code}
                  </pre>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'validation' && (
          <div className="w-full h-full bg-[#121821] p-4 overflow-auto">
            {validationStatus ? (
              <div>
                <div className={`flex items-center gap-2 mb-4 text-sm font-semibold ${
                  validationStatus.passed ? 'text-green-400' : 'text-yellow-400'
                }`}>
                  {validationStatus.passed ? (
                    <CheckCircle className="w-5 h-5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5" />
                  )}
                  {validationStatus.summary || (validationStatus.passed ? 'All checks passed' : 'Issues found')}
                </div>
                {validationStatus.results?.map((r, i) => (
                  <div key={i} className={`text-xs mb-2 p-2 rounded ${r.passed ? 'bg-green-500/10 text-green-400' : 'bg-red-500/10 text-red-400'}`}>
                    {r.passed ? '✅' : '❌'} {r.rule || r.assertion?.rule}
                  </div>
                ))}
                {validationStatus.sddVerification && (
                  <div className="mt-4 p-3 bg-[#161d29] rounded text-xs text-[#9aaeba]">
                    <div>Checked: {validationStatus.sddVerification.checkedAssertions} assertions</div>
                    <div>Passed: {validationStatus.sddVerification.passedAssertions}</div>
                    <div>Failed: {validationStatus.sddVerification.failedAssertions}</div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-figma-text-faint text-sm text-center py-8">Running validation...</div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between p-3 border-t border-figma-border-strong bg-[#161d29]">
        <div className="flex items-center gap-2 text-xs text-figma-text-faint">
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>Streaming logs...</span>
          <span>{logs.length} events</span>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              clear();
              setLogs([]);
              setSteps([]);
            }}
            className="px-2 py-1 text-xs bg-figma-border-strong hover:bg-figma-border-strong text-figma-text-alt rounded"
          >
            Clear
          </button>
          <button
            onClick={onClose}
            className="px-2 py-1 text-xs bg-red-600/20 hover:bg-red-600/40 text-red-400 rounded"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
