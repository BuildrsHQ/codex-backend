import { useState, useEffect, useCallback, useRef } from 'react';
import Head from 'next/head';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, companyApi, normalizeCompanies, peekApiCache } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import { getAvatarUrl, handleAvatarError } from '../lib/utils';
import { ShieldCheck, History, User, Filter } from 'lucide-react';
import CustomSelect from '../components/CustomSelect';

const CATEGORY_LABELS = {
  auth: 'Auth',
  team: 'Team',
  billing: 'Billing',
  deployment: 'Deployment',
  code: 'Code',
  git: 'Git',
  ai: 'AI',
  integration: 'Integration',
  system: 'System',
};

function initials(name) {
  return (name || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

export default function AuditLogs() {
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);

  const cachedComps = normalizeCompanies(peekApiCache('/api/company/my-companies')?.companies);
  const initialCompId = cachedComps[0]?._id || '';
  const initialAuditRes = initialCompId ? peekApiCache(`/api/audit-logs/company/${initialCompId}?limit=200`) : null;

  const [companies, setCompanies] = useState(cachedComps);
  const [selectedCompany, setSelectedCompany] = useState(initialCompId);
  const [logs, setLogs] = useState(() => (Array.isArray(initialAuditRes?.logs) ? initialAuditRes.logs : []));
  const [total, setTotal] = useState(() => Number(initialAuditRes?.total || 0));
  const [loading, setLoading] = useState(() => Boolean(initialCompId) && !initialAuditRes);
  const hasLoadedByKeyRef = useRef(initialAuditRes ? new Set([`${initialCompId}:`]) : new Set());
  const [category, setCategory] = useState('');
  const [error, setError] = useState(null);
  const [clock, setClock] = useState('');

  useEffect(() => {
    const tick = () => {
      setClock(new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await companyApi.getMyCompanies();
        if (res.success) {
          const comps = normalizeCompanies(res.companies);
          setCompanies(comps);
          if (comps.length > 0) setSelectedCompany((prev) => prev || comps[0]._id);
        }
      } catch (err) {
        setError(err.message || 'Failed to load workspaces');
      }
    })();
  }, []);

  const loadAuditLogs = useCallback(async ({ forceRefresh = false } = {}) => {
    if (!selectedCompany) {
      setLoading(false);
      return;
    }
    const q = new URLSearchParams({ limit: '200' });
    if (category) q.set('category', category);
    const cachePath = `/api/audit-logs/company/${selectedCompany}?${q}`;
    const key = `${selectedCompany}:${category}`;
    const peeked = !forceRefresh ? peekApiCache(cachePath) : null;
    if (peeked?.success) {
      setLogs(peeked.logs || []);
      setTotal(peeked.total || 0);
      hasLoadedByKeyRef.current.add(key);
    }
    if (!hasLoadedByKeyRef.current.has(key)) setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(cachePath, forceRefresh ? { forceRefresh: true } : undefined);
      if (res.success) {
        hasLoadedByKeyRef.current.add(key);
        setLogs(res.logs || []);
        setTotal(res.total || 0);
      } else if (!hasLoadedByKeyRef.current.has(key)) {
        setError(res.message || 'Failed to load audit logs');
      }
    } catch (err) {
      if (!hasLoadedByKeyRef.current.has(key)) {
        setError(err.message || 'Failed to load audit logs');
        setLogs([]);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedCompany, category]);

  useEffect(() => {
    loadAuditLogs();
    return subscribeRealtimeDomain(['audit', 'workspace', 'teams', 'deployments', 'agents', 'mcp', 'projects'], () => {
      loadAuditLogs({ forceRefresh: true });
    });
  }, [loadAuditLogs]);

  return (
    <AuthGuard>
      <Head>
        <title>Audit Log - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          <header className="workspace-header dash-header">
            <div>
              <p className="dash-crumb">
                BuildrsHQ <span className="sep">/</span> Security
              </p>
              <h1 className="dash-title">Audit Log</h1>
              <div className="dash-statusline">
                <span className="status-indicator status-online" />
                <span>{total} event{total !== 1 ? 's' : ''} recorded</span>
                <span className="dash-clock">· {clock || '—:——:——'}</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="dash-pill hidden md:inline-flex">
                <span className="dot" />
                {companies.find((c) => c._id === selectedCompany)?.name || 'Select workspace'}
              </span>
              <div className="min-w-[170px]">
                <CustomSelect
                  size="sm"
                  align="right"
                  ariaLabel="Filter by workspace"
                  value={selectedCompany}
                  placeholder="Select workspace"
                  onChange={(val) => setSelectedCompany(val)}
                  options={[
                    { value: '', label: 'Select workspace' },
                    ...companies.map((c) => ({ value: c._id, label: c.name })),
                  ]}
                />
              </div>
              <div className="min-w-[140px]">
                <CustomSelect
                  size="sm"
                  align="right"
                  ariaLabel="Filter by category"
                  value={category}
                  placeholder="All categories"
                  onChange={(val) => setCategory(val)}
                  options={[
                    { value: '', label: 'All categories' },
                    ...Object.entries(CATEGORY_LABELS).map(([key, label]) => ({ value: key, label })),
                  ]}
                />
              </div>
            </div>
          </header>

          <div className="workspace-content">
            <div className="dash-content">
              <section className="dash-section">
                <div className="dash-section-head">
                  <div className="dash-eyebrow">
                    <span className="dot" />
                    <b>Activity</b> · audit trail
                  </div>
                  <span className="badge-count">{total} event{total !== 1 ? 's' : ''}</span>
                </div>

                <div className="workspace-card">
                  <div className="workspace-card-body">
                    {!selectedCompany ? (
                      <p className="text-sm text-muted">Select a workspace to view its audit log.</p>
                    ) : loading ? (
                      <p className="text-sm text-muted">Loading events...</p>
                    ) : error ? (
                      <p className="text-sm text-figma-error-soft">{error}</p>
                    ) : logs.length === 0 ? (
                      <div className="text-center py-10">
                        <Filter className="w-8 h-8 mx-auto mb-2" style={{ color: 'var(--figma-border-strong)' }} />
                        <p className="text-sm text-muted">
                          No activity yet. Events are recorded for deployments, file changes, git operations, invites and AI actions.
                        </p>
                      </div>
                    ) : (
                      <div className="audit-table">
                        {logs.map((log, i) => (
                          <div key={log._id || i} className="audit-row">
                            <div className="audit-avatar">
                              {log.actor?.profilePicture ? (
                                <img src={getAvatarUrl(log.actor, log.actor?.fullName || log.email || 'U')} onError={handleAvatarError(log.actor?.fullName || log.email || 'U')} alt="" className="rounded-full w-8 h-8 object-cover" />
                              ) : (
                                <span className="audit-avatar-initials">{initials(log.actor?.fullName || log.email)}</span>
                              )}
                            </div>
                            <div className="audit-main">
                              <div className="audit-title">
                                <span className="audit-event">{log.event}</span>
                                <span className="badge-count">
                                  {CATEGORY_LABELS[log.category] || log.category}
                                </span>
                              </div>
                              <div className="audit-meta">
                                {log.target ? <span className="audit-target">{log.target}</span> : null}
                                <span className="audit-actor">
                                  <User className="w-3 h-3 inline align-text-bottom mr-0.5" />
                                  {log.actor?.fullName || log.email || 'Unknown'}
                                </span>
                              </div>
                            </div>
                            <div className="audit-time">{formatTime(log.createdAt)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>
          </div>
        </main>
      </div>
    </AuthGuard>
  );
}