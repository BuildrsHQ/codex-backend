export const DONE_TASK_STATUSES = ['done', 'completed'];
export const IN_PROGRESS_TASK_STATUSES = ['in_progress', 'in-progress', 'running'];
export const REVIEW_TASK_STATUSES = ['in_review', 'review'];
export const ACTIVE_DEPLOY_STATUSES = ['pending', 'building', 'deploying'];
export const ACTIVE_AGENT_STATUSES = ['queued', 'running', 'approving'];
export const REVIEW_AGENT_STATUSES = ['awaiting_review', 'awaiting_approval'];

export function normalizeId(value) {
  if (!value) return null;
  if (typeof value === 'object') {
    const raw = value._id || value.id;
    return raw ? String(raw) : null;
  }
  return String(value);
}

export function normalizeRepoSlug(value) {
  if (!value) return null;
  const cleaned = String(value)
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return cleaned.includes('/') ? cleaned : null;
}

export function slugifyName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

export function computeLatestTimestamp(...values) {
  let bestMs = 0;
  for (const value of values) {
    if (!value) continue;
    const ms = new Date(value).getTime();
    if (Number.isFinite(ms) && ms > bestMs) bestMs = ms;
  }
  return bestMs ? new Date(bestMs).toISOString() : null;
}

/**
 * Match a deployment record to a LocalProject using every reliable link:
 *   1) Explicit projectKey or raw projectId
 *   2) Normalized GitHub repoFullName (full `owner/repo` or short repo name)
 *   3) Unlinked legacy fallback: exact name slug match on subdomain or unique workspaceId
 */
export function deploymentMatchesProject(deployment, project, allProjects = []) {
  if (!deployment || !project) return false;
  const pid = normalizeId(project.id || project._id);
  if (!pid) return false;

  const depKey = deployment.projectKey ? String(deployment.projectKey) : null;
  const depPid = normalizeId(deployment.projectId);
  if (depKey && depKey === pid) return true;
  if (depPid && depPid === pid) return true;
  if ((depKey && depKey !== pid) || (depPid && depPid !== pid)) return false;

  const projectRepo = normalizeRepoSlug(project.githubRepoName || project.githubRepoUrl);
  const depRepoRaw = deployment.repoFullName ? String(deployment.repoFullName).trim().toLowerCase() : null;
  const depRepoSlug = normalizeRepoSlug(depRepoRaw);
  if (projectRepo && depRepoSlug && projectRepo === depRepoSlug) return true;
  if (projectRepo && depRepoRaw && !depRepoRaw.includes('/')) {
    const shortProjectRepo = projectRepo.split('/').pop();
    if (shortProjectRepo && shortProjectRepo === depRepoRaw) return true;
  }

  // Legacy unlinked deployment fallback when neither projectKey nor repoFullName is set.
  if (!depRepoRaw) {
    const projectSlug = slugifyName(project.name);
    const depSubdomain = slugifyName(deployment.subdomain);
    if (projectSlug && depSubdomain && depSubdomain === projectSlug) return true;

    const projectWs = normalizeId(project.workspaceId);
    const depWs = normalizeId(deployment.workspaceId);
    if (projectWs && depWs && projectWs === depWs) {
      const sameWsProjects = allProjects.filter((p) => normalizeId(p.workspaceId) === projectWs);
      if (sameWsProjects.length === 1) return true;
    }
  }

  return false;
}

export function agentRunMatchesProject(run, project, projectTaskIds = new Set()) {
  if (!run || !project) return false;
  const pid = normalizeId(project.id || project._id);
  const runPid = normalizeId(run.projectId);
  if (pid && runPid && runPid === pid) return true;
  const runTaskId = normalizeId(run.taskId);
  if (runTaskId && projectTaskIds.has(runTaskId)) return true;
  return false;
}

/**
 * Enrich projects returned from `/api/projects` with live client-fetched
 * tasks, deployments, agent sessions, and specs so cards show real metrics
 * regardless of whether the remote backend returned inline aggregates.
 */
export function enrichProjectsWithLiveData(
  projects = [],
  { tasks = null, deployments = null, agentRuns = null, specsByProject = null } = {}
) {
  return projects.map((project) => {
    const pid = normalizeId(project.id || project._id);
    if (!pid) return project;

    const projectTasks = Array.isArray(tasks)
      ? tasks.filter((t) => normalizeId(t.projectId) === pid)
      : null;

    let taskStats = project.taskStats || { total: 0, completed: 0, inProgress: 0, inReview: 0, blocked: 0, open: 0 };
    if (projectTasks) {
      let completed = 0;
      let inProgress = 0;
      let inReview = 0;
      let blocked = 0;
      for (const task of projectTasks) {
        const status = String(task.status || 'pending').toLowerCase();
        if (DONE_TASK_STATUSES.includes(status)) completed += 1;
        else if (IN_PROGRESS_TASK_STATUSES.includes(status)) inProgress += 1;
        else if (REVIEW_TASK_STATUSES.includes(status)) inReview += 1;
        else if (status === 'blocked') blocked += 1;
      }
      const total = projectTasks.length;
      taskStats = {
        total,
        completed,
        inProgress,
        inReview,
        blocked,
        open: Math.max(0, total - completed),
      };
    }

    const progress = taskStats.total > 0
      ? Math.round((taskStats.completed / taskStats.total) * 100)
      : Math.min(100, Math.max(0, Number(project.progress) || 0));

    const projectDeployments = Array.isArray(deployments)
      ? [...deployments]
          .filter((d) => deploymentMatchesProject(d, project, projects))
          .sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0))
      : null;

    let deploymentStats = project.deploymentStats || { total: 0, live: 0, active: 0, failed: 0, latest: null };
    if (projectDeployments && (projectDeployments.length > 0 || !project.deploymentStats)) {
      deploymentStats = {
        total: projectDeployments.length,
        live: projectDeployments.filter((d) => d.status === 'success').length,
        active: projectDeployments.filter((d) => ACTIVE_DEPLOY_STATUSES.includes(d.status)).length,
        failed: projectDeployments.filter((d) => d.status === 'failed').length,
        latest: projectDeployments[0] || null,
      };
    }

    const projectTaskIds = new Set((projectTasks || []).map((t) => normalizeId(t.id || t._id)).filter(Boolean));
    const projectAgents = Array.isArray(agentRuns)
      ? [...agentRuns]
          .filter((run) => agentRunMatchesProject(run, project, projectTaskIds))
          .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
      : null;

    let agentStats = project.agentStats || { total: 0, running: 0, awaitingReview: 0, latest: null };
    if (projectAgents && (projectAgents.length > 0 || !project.agentStats)) {
      agentStats = {
        total: projectAgents.length,
        running: projectAgents.filter((r) => ACTIVE_AGENT_STATUSES.includes(r.status)).length,
        awaitingReview: projectAgents.filter((r) => REVIEW_AGENT_STATUSES.includes(r.status)).length,
        latest: projectAgents[0] || null,
      };
    }

    const specs = specsByProject && specsByProject.has(pid) ? specsByProject.get(pid) : null;
    const specCount = specs ? specs.length : (Number(project.specCount) || 0);
    const approvedSpecCount = specs
      ? specs.filter((s) => s.verdict === 'pass' || s.status === 'healthy').length
      : (Number(project.approvedSpecCount) || 0);

    const lastActivityAt = computeLatestTimestamp(
      project.lastActivityAt,
      project.updatedAt,
      projectTasks?.[0]?.updatedAt || projectTasks?.[0]?.createdAt,
      projectDeployments?.[0]?.updatedAt || projectDeployments?.[0]?.createdAt,
      projectAgents?.[0]?.updatedAt || projectAgents?.[0]?.createdAt,
      specs?.[0]?.updatedAt
    );

    return {
      ...project,
      id: pid,
      progress,
      taskStats,
      deploymentStats,
      agentStats,
      specCount,
      approvedSpecCount,
      fileCount: Number(project.fileCount ?? project.provisionedFileCount) || 0,
      lastActivityAt: lastActivityAt || project.updatedAt,
    };
  });
}
