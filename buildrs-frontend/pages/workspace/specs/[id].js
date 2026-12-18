import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/router';
import dynamic from 'next/dynamic';
import Head from 'next/head';
import Sidebar from '../../../components/Sidebar';
import AuthGuard from '../../../components/AuthGuard';
import useAuthStore from '../../../store/authStore';
import { apiFetch, peekApiCache } from '../../../lib/api';
import { subscribeRealtimeDomain } from '../../../lib/realtimeClient';
import PageHeader from '../../../components/PageHeader';
import { AgentCoreGlyph, ValidationGateGlyph } from '../../../components/DashboardIcons';
import { GitBranch, AlertTriangle, CheckCircle } from 'lucide-react';

const SpecEditor = dynamic(() => import('../../../components/SpecEditor'), { ssr: false });
const LiveExecutionDrawer = dynamic(() => import('../../../components/LiveExecutionDrawer'), { ssr: false });

export default function SpecWorkspace() {
  const router = useRouter();
  const { id: specId } = router.query;
  const user = useAuthStore((s) => s.user);
  const cachedSpec = specId ? peekApiCache(`/api/v1/specs/${specId}`)?.spec : null;
  const [spec, setSpec] = useState(cachedSpec);
  const [loading, setLoading] = useState(() => !cachedSpec);
  const hasLoadedRef = useRef(Boolean(cachedSpec));
  const [error, setError] = useState(null);
  const [showDrawer, setShowDrawer] = useState(false);
  const [executionId, setExecutionId] = useState(null);
  const [taskId, setTaskId] = useState(null);
  const [driftReport, setDriftReport] = useState(null);
  const [verificationResult, setVerificationResult] = useState(null);

  const loadSpec = useCallback(async ({ forceRefresh = false } = {}) => {
    if (!specId) return;
    const peeked = !forceRefresh ? peekApiCache(`/api/v1/specs/${specId}`)?.spec : null;
    if (peeked) {
      setSpec(peeked);
      hasLoadedRef.current = true;
    }
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const result = await apiFetch(`/api/v1/specs/${specId}`, forceRefresh ? { forceRefresh: true } : undefined);
      if (result.success) {
        hasLoadedRef.current = true;
        setSpec(result.spec);
      } else if (!hasLoadedRef.current) {
        setError(result.message);
      }
    } catch (err) {
      if (!hasLoadedRef.current) setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [specId]);

  useEffect(() => {
    if (!specId) return undefined;
    loadSpec();
    return subscribeRealtimeDomain(['specs', 'projects'], () => {
      loadSpec({ forceRefresh: true });
    });
  }, [specId, loadSpec]);

  const handleDelegate = (result) => {
    setExecutionId(result.execution?._id);
    setTaskId(result.taskId);
    setShowDrawer(true);
  };

  const handleDriftDetected = (report) => {
    setDriftReport(report);
  };

  const handleVerify = (result) => {
    setVerificationResult(result);
  };

  if (loading) {
    return (
      <div className="workspace-container min-h-screen bg-[#0f131c]">
        <Sidebar />
        <main className="workspace-main flex-1 overflow-auto bg-[#0f131c] p-6" role="status" aria-label="Loading specification workspace">
          <div className="space-y-6">
            <div className="space-y-2.5">
              <div className="h-3.5 w-36 animate-pulse rounded bg-white/[0.06]" />
              <div className="h-8 w-64 animate-pulse rounded bg-white/[0.09]" />
              <div className="h-3.5 w-48 animate-pulse rounded bg-white/[0.05]" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0f1521]">
              {[0, 1, 2].map((cell) => (
                <div key={cell} className="p-4 space-y-2">
                  <div className="h-3 w-24 animate-pulse rounded bg-white/[0.06]" />
                  <div className="h-5 w-14 animate-pulse rounded bg-white/[0.09]" />
                </div>
              ))}
            </div>
            <div className="flex gap-3">
              <div className="h-[34px] w-40 animate-pulse rounded-md bg-[#12dce5]/20" />
              <div className="h-[34px] w-28 animate-pulse rounded-md bg-[#0f1521]" />
            </div>
            <div className="h-[460px] animate-pulse rounded-lg border border-white/[0.08] bg-[#0f1521]" />
          </div>
        </main>
      </div>
    );
  }

  if (error) {
    return (
      <div className="workspace-container min-h-screen bg-[#0b0f17]">
        <Sidebar />
        <main className="workspace-main flex flex-1 items-center justify-center bg-[#0b0f17] p-6 text-[#ec8f8f]">
          <div className="rounded-lg border border-[#ff8189]/30 bg-[#0f1521] px-6 py-5 text-center">
            <p className="text-[13px] font-medium">{error}</p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>Spec: {spec?.title} - BuildrsHQ</title>
      </Head>
      <div className="workspace-container min-h-screen bg-[#0b0f17]">
        <Sidebar />
        <main className="workspace-main flex-1 p-6 bg-[#0b0f17] overflow-auto">
          <div className="mb-5">
            <PageHeader
              breadcrumbs={[{ label: 'Specifications', href: '/specs' }, { label: spec?.title || 'Specification' }]}
              title={(
                <span className="flex items-center gap-2.5">
                  <span>{spec?.title}</span>
                  {spec?.specId && (
                    <span className="rounded border border-white/[0.1] bg-[#080c13] px-2 py-0.5 font-mono text-[11px] font-medium text-[#12dce5]">
                      {spec.specId}
                    </span>
                  )}
                </span>
              )}
              meta={(
                <>
                  <span>Updated: {spec?.updatedAt ? new Date(spec.updatedAt).toLocaleDateString() : 'Never'}</span>
                  {spec?.targetModules?.length > 0 && (
                    <span className="flex items-center gap-1">
                      <GitBranch className="w-3 h-3" /> {spec.targetModules.length} modules
                    </span>
                  )}
                  {spec?.assertions?.length > 0 && (
                    <span className="flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> {spec.assertions.length} assertions
                    </span>
                  )}
                </>
              )}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.06] mb-5 rounded-lg border border-white/[0.08] bg-[#0f1521]">
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-[#64748b]">Target Modules</div>
              <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums text-[#f8fafc]">{spec?.targetModules?.length || 0}</div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-[#64748b]">Assertions</div>
              <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums text-[#f8fafc]">{spec?.assertions?.length || 0}</div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-[#64748b]">Verification</div>
              <div className={`mt-1 text-[16px] font-semibold ${verificationResult?.verdict === 'pass' ? 'text-[#56e5a9]' : verificationResult?.verdict === 'fail' ? 'text-[#ff9aa0]' : 'text-[#e5b84a]'}`}>
                {verificationResult
                  ? verificationResult.verdict === 'pass'
                    ? 'Passed'
                    : verificationResult.verdict === 'fail'
                      ? 'Failed'
                      : 'Not evaluated'
                  : 'Pending'}
              </div>
            </div>
          </div>

          <div className="mb-4 flex flex-wrap gap-3">
            <button
              onClick={() => setShowDrawer(true)}
              className="ov-btn-primary"
            >
              <AgentCoreGlyph className="w-4 h-4" />
              Delegate to Agent
            </button>
            <button
              onClick={() => {
                setDriftReport(null);
                setVerificationResult(null);
              }}
              className="ov-btn-outline"
            >
              <ValidationGateGlyph className="w-4 h-4" />
              Check Drift
            </button>
          </div>

          {driftReport && driftReport.totalWarnings > 0 && (
            <div className="mb-4 p-4 bg-[#ff8189]/[0.06] border border-[#ff8189]/25 rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle className="w-4 h-4 text-[#e5b84a]" />
                <span className="text-[13px] font-semibold text-[#e5b84a]">{driftReport.totalWarnings} Drift Warning(s)</span>
              </div>
              <div className="space-y-1.5">
                {driftReport.reports?.map((r, i) => (
                  <div key={i} className="text-[12px] text-[#e2e8f0] bg-[#080c13] border border-white/[0.07] px-3 py-2 rounded-md flex items-center gap-2">
                    <span className="text-[#ec8f8f]">{r.message}</span>
                    <span className="text-[#7c8ca1] font-mono text-[11px] ml-auto">{r.file}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {driftReport && driftReport.totalWarnings === 0 && (
            <div className="mb-4 p-4 bg-[#56e5a9]/[0.06] border border-[#56e5a9]/25 rounded-lg">
              <div className="flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-[#56e5a9]" />
                <span className="text-[13px] font-semibold text-[#56e5a9]">No drift detected</span>
              </div>
            </div>
          )}

          <SpecEditor
            specId={specId}
            projectId={spec?.projectId}
            workspaceId={spec?.workspaceId}
            onDriftDetected={handleDriftDetected}
          />
        </main>
      </div>

      {showDrawer && (
        <LiveExecutionDrawer
          taskId={taskId}
          executionId={executionId}
          isOpen={showDrawer}
          onClose={() => setShowDrawer(false)}
        />
      )}
    </>
  );
}

export async function getServerSideProps(context) {
  return { props: {} };
}
