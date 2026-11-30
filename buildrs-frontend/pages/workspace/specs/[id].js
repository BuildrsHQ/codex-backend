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
import { AgentCoreGlyph, SpecContractGlyph, ValidationGateGlyph } from '../../../components/DashboardIcons';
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
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[0, 1, 2].map((cell) => (
                <div key={cell} className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-4 space-y-2">
                  <div className="h-3 w-24 animate-pulse rounded bg-white/[0.06]" />
                  <div className="h-6 w-14 animate-pulse rounded bg-white/[0.09]" />
                </div>
              ))}
            </div>
            <div className="flex gap-3">
              <div className="h-9 w-40 animate-pulse rounded-lg bg-[#12dce5]/25" />
              <div className="h-9 w-28 animate-pulse rounded-lg bg-[#101d2c]" />
            </div>
            <div className="h-[460px] animate-pulse rounded-xl border border-white/[0.08] bg-[#101d2c]/85" />
          </div>
        </main>
      </div>
    );
  }

  if (error) {
    return (
      <div className="workspace-container min-h-screen bg-[#0f131c]">
        <Sidebar />
        <main className="workspace-main flex flex-1 items-center justify-center bg-[#0f131c] p-6 text-[#ec8f8f]">
          <div className="rounded-xl border border-[#ec1414]/25 bg-[#101d2c]/90 px-6 py-5 text-center">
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
      <div className="workspace-container min-h-screen bg-[#0f131c]">
        <Sidebar />
        <main className="workspace-main flex-1 p-6 bg-[#0f131c] overflow-auto">
          <div className="mb-6">
            <PageHeader
              breadcrumbs={[{ label: 'Specifications', href: '/specs' }, { label: spec?.title || 'Specification' }]}
              title={(
                <span className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#9a4ff8]/30 bg-[#9a4ff8]/10">
                    <SpecContractGlyph className="h-4 w-4" />
                  </span>
                  {spec?.title}
                  <span className="rounded-md border border-[#9a4ff8]/30 bg-[#9a4ff8]/10 px-2 py-0.5 font-mono text-[11px] font-medium text-[#c795e8]">
                    {spec?.specId}
                  </span>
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

          <div className="grid grid-cols-1 gap-4 mb-6 md:grid-cols-3">
            <div className="p-4 bg-[#101d2c]/90 rounded-xl border border-white/[0.08]">
              <div className="text-[11px] font-medium text-[#909cad] mb-1">Target Modules</div>
              <div className="font-mono text-[20px] font-bold tabular-nums text-white">{spec?.targetModules?.length || 0}</div>
            </div>
            <div className="p-4 bg-[#101d2c]/90 rounded-xl border border-white/[0.08]">
              <div className="text-[11px] font-medium text-[#909cad] mb-1">Assertions</div>
              <div className="font-mono text-[20px] font-bold tabular-nums text-white">{spec?.assertions?.length || 0}</div>
            </div>
            <div className="p-4 bg-[#101d2c]/90 rounded-xl border border-white/[0.08]">
              <div className="text-[11px] font-medium text-[#909cad] mb-1">Verification</div>
              <div className={`text-[18px] font-bold ${verificationResult?.verdict === 'pass' ? 'text-[#56e5a9]' : verificationResult?.verdict === 'fail' ? 'text-[#ec8f8f]' : 'text-[#e5b84a]'}`}>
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
            <div className="mb-4 p-4 bg-[#ec1414]/[0.06] border border-[#ec1414]/25 rounded-xl">
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle className="w-4 h-4 text-[#e5b84a]" />
                <span className="text-[13px] font-semibold text-[#e5b84a]">{driftReport.totalWarnings} Drift Warning(s)</span>
              </div>
              <div className="space-y-1.5">
                {driftReport.reports?.map((r, i) => (
                  <div key={i} className="text-[12px] text-[#dee2f6] bg-[#0a0d15] border border-white/[0.06] px-3 py-2 rounded-lg flex items-center gap-2">
                    <span className="text-[#ec8f8f]">{r.message}</span>
                    <span className="text-[#909cad] font-mono text-[11px] ml-auto">{r.file}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {driftReport && driftReport.totalWarnings === 0 && (
            <div className="mb-4 p-4 bg-[#56e5a9]/[0.06] border border-[#56e5a9]/25 rounded-xl">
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
