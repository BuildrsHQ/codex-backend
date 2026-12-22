import { ArrowUpRight, GitBranch } from 'lucide-react';

function statusDotClass(status = '') {
  const s = String(status).toLowerCase();
  if (s === 'done' || s === 'completed') return 'bg-[#56e5a9]';
  if (s === 'review' || s === 'in_review') return 'bg-[#e5b84a]';
  if (s === 'in_progress' || s === 'active') return 'bg-[#12dce5]';
  return 'bg-[#64748b]';
}

export default function ProjectsAndSprintPanel({
  projects = [],
  sprint,
  sprintTotals,
  onNavigate,
  onNewProject,
}) {
  const visibleProjects = (projects || []).slice(0, 4);
  const sprintItems = (sprint?.items || []).slice(0, 6);

  return (
    <div className="lg:col-span-7 divide-y divide-white/[0.06] min-w-0">
      {/* Projects Section */}
      <section className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 mb-3.5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[13px] font-semibold tracking-tight text-[#e2e8f0]">Projects</h2>
            <span className="font-mono text-[11px] text-[#64748b] tabular-nums">{projects.length}</span>
          </div>
          <div className="flex items-center gap-3 text-[12px]">
            <button
              type="button"
              onClick={onNewProject}
              className="text-[#94a3b8] hover:text-white transition"
            >
              + New
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/projects')}
              className="text-[#94a3b8] hover:text-white transition"
            >
              All projects →
            </button>
          </div>
        </div>

        {visibleProjects.length === 0 ? (
          <div className="rounded-md border border-dashed border-white/[0.1] bg-[#090d16] px-4 py-5 text-center">
            <p className="text-[12.5px] text-[#8b9bb0]">No projects created yet.</p>
            <button
              type="button"
              onClick={onNewProject}
              className="mt-2.5 rounded-md border border-white/[0.12] bg-[#111826] px-3 py-1.5 text-[12px] font-medium text-white hover:border-white/[0.24]"
            >
              Create project
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-px overflow-hidden rounded-md border border-white/[0.07] bg-white/[0.07]">
            {visibleProjects.map((project) => {
              const projectId = project._id || project.id;
              const projectHref = projectId ? `/projects?id=${encodeURIComponent(projectId)}` : '/projects';
              const editorHref = projectId ? `/editor?projectId=${encodeURIComponent(projectId)}` : '/editor';
              const deployHref = projectId ? `/deploy?projectId=${encodeURIComponent(projectId)}` : '/deploy';
              return (
                <div
                  key={projectId || project.name}
                  role="button"
                  tabIndex={0}
                  onClick={() => onNavigate(projectHref)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onNavigate(projectHref);
                    }
                  }}
                  aria-label={`Open ${project.name} project`}
                  className="group cursor-pointer bg-[#090d16] p-3.5 flex flex-col justify-between gap-3 transition hover:bg-[#0d1320] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#12dce5]/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[#f1f5f9] group-hover:text-white truncate text-left">
                        {project.name}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[#64748b] shrink-0">
                        <GitBranch className="h-2.5 w-2.5" />
                        {project.branch || 'main'}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] text-[#7c8ca1] line-clamp-1">
                      {project.description || 'Workspace repository'}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 text-[11.5px] text-[#64748b]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigate(editorHref);
                      }}
                      className="hover:text-[#e2e8f0] transition"
                    >
                      Editor
                    </button>
                    <span className="text-white/[0.12]">·</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigate('/ai-agents');
                      }}
                      className="hover:text-[#e2e8f0] transition"
                    >
                      Agent
                    </button>
                    <span className="text-white/[0.12]">·</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigate(deployHref);
                      }}
                      className="hover:text-[#e2e8f0] transition"
                    >
                      Deploy
                    </button>
                    <ArrowUpRight className="ml-auto h-3.5 w-3.5 opacity-0 group-hover:opacity-100 text-[#94a3b8] transition" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Current Sprint */}
      <section className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[13px] font-semibold tracking-tight text-[#e2e8f0]">Current Sprint</h2>
            {sprintTotals.total > 0 && (
              <span className="font-mono text-[11px] text-[#64748b] tabular-nums">
                {sprintTotals.done}/{sprintTotals.total} done
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/tasks')}
            className="text-[12px] text-[#94a3b8] hover:text-white transition"
          >
            All tasks →
          </button>
        </div>

        {sprintTotals.total > 0 && (
          <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-white/[0.06] flex">
            <div className="bg-[#56e5a9]" style={{ width: `${sprintTotals.donePct}%` }} />
            <div className="bg-[#e5b84a]" style={{ width: `${sprintTotals.revPct}%` }} />
            <div className="bg-[#12dce5]" style={{ width: `${sprintTotals.progPct}%` }} />
          </div>
        )}

        {sprintItems.length === 0 ? (
          <p className="text-[12.5px] text-[#64748b] py-2">
            No active sprint tasks. Create tasks from a spec or project board.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.05] border-t border-b border-white/[0.06]">
            {sprintItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate('/tasks')}
                className="w-full flex items-center justify-between gap-3 py-2.5 px-1.5 text-left transition hover:bg-white/[0.025]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${statusDotClass(item.status)}`} />
                  {item.code && (
                    <span className="font-mono text-[11px] text-[#64748b] shrink-0 tabular-nums">
                      {item.code}
                    </span>
                  )}
                  <span className="text-[12.5px] text-[#e2e8f0] truncate">{item.title}</span>
                </div>
                <span className="font-mono text-[11px] capitalize text-[#64748b] shrink-0">
                  {String(item.status || 'todo').replace('_', ' ')}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
