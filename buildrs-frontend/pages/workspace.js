import { useState, useEffect, useCallback, useRef } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, companyApi, peekApiCache, projectApi } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import { getAvatarUrl, handleAvatarError } from '../lib/utils';
import { Plus, FolderOpen, Users, Calendar, X } from 'lucide-react';

export default function Workspace() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);

  const cachedCompanies = peekApiCache('/api/company/my-companies')?.companies;
  const cachedProjects = peekApiCache('/api/projects')?.projects;
  const hasCachedInitial = Array.isArray(cachedCompanies) && Array.isArray(cachedProjects);
  const [workspaces, setWorkspaces] = useState(() => (Array.isArray(cachedCompanies) ? cachedCompanies : []));
  const [projects, setProjects] = useState(() => (Array.isArray(cachedProjects) ? cachedProjects : []));
  const [loading, setLoading] = useState(() => !hasCachedInitial);
  const hasLoadedRef = useRef(hasCachedInitial);
  const [selectedWorkspace, setSelectedWorkspace] = useState(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [error, setError] = useState('');

  const loadWorkspaces = useCallback(async ({ forceRefresh = false } = {}) => {
    try {
      if (!hasLoadedRef.current) setLoading(true);
      const opts = forceRefresh ? { forceRefresh: true } : {};
      const [companyRes, projectRes] = await Promise.all([
        companyApi.getMyCompanies(opts),
        projectApi.list(opts),
      ]);
      hasLoadedRef.current = true;
      setWorkspaces(companyRes.companies || []);
      setProjects(projectRes.projects || []);
    } catch (err) {
      console.error('Failed to load workspaces:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaces();
    return subscribeRealtimeDomain(['workspace', 'projects'], () => {
      loadWorkspaces({ forceRefresh: true });
    });
  }, [loadWorkspaces]);

  const getProjectCount = (workspaceId) => {
    return projects.filter((p) => p.workspaceId === workspaceId).length;
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError('');
    try {
      await apiFetch('/api/company/create', {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim(), description: newDescription.trim() }),
      });
      setNewName('');
      setNewDescription('');
      setShowCreateModal(false);
      await loadWorkspaces();
    } catch (err) {
      setError(err.message || 'Failed to create workspace');
    } finally {
      setCreating(false);
    }
  };

  const handleSelectWorkspace = (workspace) => {
    setSelectedWorkspace(
      selectedWorkspace?._id === workspace._id ? null : workspace
    );
  };

  const formatDate = (date) => {
    if (!date) return 'N/A';
    return new Date(date).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  return (
    <AuthGuard>
      <Head>
        <title>Workspace - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          <header className="workspace-header dash-header">
            <div className="min-w-0">
              <div className="dash-crumb">
                <span>WORKSPACE</span>
                <span className="sep">/</span>
                <span>ORGANIZATIONS</span>
              </div>
              <h1 className="dash-title">Workspace</h1>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="btn-workspace btn-primary"
                onClick={() => setShowCreateModal(true)}
              >
                <Plus className="w-4 h-4" />
                <span>New Workspace</span>
              </button>
            </div>
          </header>

          <div className="workspace-content p-6">
            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-4 space-y-3">
                    <div className="h-4 w-32 animate-pulse rounded bg-white/[0.08]" />
                    <div className="h-3 w-full animate-pulse rounded bg-white/[0.05]" />
                    <div className="h-3 w-24 animate-pulse rounded bg-white/[0.04]" />
                  </div>
                ))}
              </div>
            ) : workspaces.length === 0 ? (
              <div className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-10 text-center">
                <div className="mx-auto mb-3 inline-flex h-9 w-9 items-center justify-center rounded-md border border-white/[0.08] bg-[#080c13] text-[#12dce5]">
                  <FolderOpen className="w-4 h-4" />
                </div>
                <h2 className="text-[15px] font-semibold text-[#f8fafc] mb-1">No workspaces yet</h2>
                <p className="text-[12.5px] text-[#7c8ca1] mb-5">
                  Create your first workspace to organize projects and collaborate with your team.
                </p>
                <button
                  type="button"
                  className="btn-workspace btn-primary"
                  onClick={() => setShowCreateModal(true)}
                >
                  <Plus className="w-4 h-4" />
                  Create Workspace
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                  {workspaces.map((ws) => (
                    <div
                      key={ws._id}
                      className={`workspace-card cursor-pointer transition-colors ${
                        selectedWorkspace?._id === ws._id
                          ? 'ring-1 ring-[#12dce5]/60 border-[#12dce5]/40'
                          : ''
                      }`}
                      onClick={() => handleSelectWorkspace(ws)}
                    >
                      <div className="workspace-card-header">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="workspace-card-title">{ws.name}</h2>
                          <span className="rounded border border-[#12dce5]/30 bg-[#12dce5]/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#12dce5] tabular-nums">
                            {getProjectCount(ws._id)} projects
                          </span>
                        </div>
                      </div>
                      <div className="workspace-card-body">
                        <p className="text-[12.5px] text-[#7c8ca1] mb-4 line-clamp-2">
                          {ws.description || 'No description provided.'}
                        </p>
                        <div className="flex items-center gap-4 font-mono text-[11px] text-[#64748b] tabular-nums">
                          <div className="flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5" />
                            <span>{ws.members?.length || 0}/{ws.memberLimit || '∞'} members</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5" />
                            <span>{formatDate(ws.createdAt)}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {selectedWorkspace && (
                  <div className="workspace-card">
                    <div className="workspace-card-header">
                      <div className="flex items-center justify-between">
                        <h2 className="workspace-card-title">
                          Projects in {selectedWorkspace.name}
                        </h2>
                        <button
                          type="button"
                          className="text-[#7c8ca1] hover:text-white"
                          onClick={() => setSelectedWorkspace(null)}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <div className="workspace-card-body">
                      {projects.filter((p) => p.workspaceId === selectedWorkspace._id).length === 0 ? (
                        <div className="text-center py-8 text-[12.5px] text-[#7c8ca1]">
                          <FolderOpen className="w-5 h-5 mx-auto mb-2 text-[#64748b]" />
                          <p>No projects in this workspace yet.</p>
                        </div>
                      ) : (
                        <div className="divide-y divide-white/[0.06] rounded-md border border-white/[0.06] bg-[#080c13]">
                          {projects
                            .filter((p) => p.workspaceId === selectedWorkspace._id)
                            .map((project) => (
                              <div
                                key={project.id || project._id}
                                className="flex items-center justify-between px-4 py-3"
                              >
                                <div className="flex items-center gap-3">
                                  <FolderOpen className="w-4 h-4 text-[#12dce5]" />
                                  <div>
                                    <p className="text-[13px] font-medium text-[#f1f5f9]">
                                      {project.name}
                                    </p>
                                    <p className="text-[12px] text-[#7c8ca1]">
                                      {project.description || 'No description'}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-3">
                                  {project.status && (
                                    <span className="font-mono text-[11px] text-[#94a3b8] capitalize">
                                      {project.status}
                                    </span>
                                  )}
                                  {typeof project.progress === 'number' && (
                                    <div className="w-16 h-1.5 bg-white/[0.07] rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-[#12dce5] rounded-full"
                                        style={{ width: `${project.progress}%` }}
                                      />
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {showCreateModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-[9999] p-4" onClick={() => setShowCreateModal(false)}>
          <div className="ws-modal w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-5 border-b border-white/[0.06] pb-3.5">
              <h2 className="ws-modal-title">New Workspace</h2>
              <button
                type="button"
                className="text-[#7c8ca1] hover:text-white"
                onClick={() => {
                  setShowCreateModal(false);
                  setError('');
                  setNewName('');
                  setNewDescription('');
                }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate}>
              <div className="mb-4">
                <label className="ws-label">
                  Workspace Name
                </label>
                <input
                  type="text"
                  className="ws-input"
                  placeholder="e.g. My Team"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="mb-5">
                <label className="ws-label">
                  Description
                </label>
                <textarea
                  className="ws-textarea resize-none"
                  rows={3}
                  placeholder="What is this workspace for?"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                />
              </div>

              {error && (
                <p className="text-red-400 text-sm mb-4">{error}</p>
              )}

              <div className="flex gap-3">
                <button
                  type="button"
                  className="btn-workspace btn-secondary flex-1"
                  onClick={() => {
                    setShowCreateModal(false);
                    setError('');
                    setNewName('');
                    setNewDescription('');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-workspace btn-primary flex-1"
                  disabled={!newName.trim() || creating}
                >
                  {creating ? 'Creating...' : 'Create Workspace'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AuthGuard>
  );
}
