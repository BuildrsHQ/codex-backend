import { ArrowRight, Plus } from 'lucide-react';

const STEPS = [
  {
    num: '01',
    title: 'Create or import a project',
    desc: 'Connect a GitHub repository or start a blank workspace.',
    action: 'New project',
    key: 'project',
  },
  {
    num: '02',
    title: 'Write a spec or run an AI agent',
    desc: 'Generate reviewable multi-file diffs with lint and test checks.',
    action: 'Open AI Agent',
    key: 'agent',
  },
  {
    num: '03',
    title: 'Approve & ship to production',
    desc: 'Merge verified changes and deploy with instant 1-click rollbacks.',
    action: 'Connect integrations',
    key: 'integrations',
  },
];

export default function DashboardLaunchpad({ onCreateProject, onOpenAgent, onOpenIntegrations }) {
  const handleStep = (key) => {
    if (key === 'project') onCreateProject();
    else if (key === 'agent') onOpenAgent();
    else onOpenIntegrations();
  };

  return (
    <section className="rounded-lg border border-white/[0.08] bg-[#0f1521] overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-5 border-b border-white/[0.07]">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#7c8ca1]">
            Workspace Setup
          </p>
          <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-[#f1f5f9]">
            No active projects yet
          </h2>
          <p className="mt-1 text-[13px] text-[#8b9bb0]">
            Create your first project to unlock spec-driven AI agents, live editing, and deployments.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateProject}
          className="btn-workspace btn-primary self-start sm:self-center shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          New Project
        </button>
      </div>

      <div className="divide-y divide-white/[0.06]">
        {STEPS.map((step) => (
          <div
            key={step.num}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 transition hover:bg-white/[0.02]"
          >
            <div className="flex items-start sm:items-center gap-4">
              <span className="font-mono text-[11px] font-semibold text-[#64748b] tabular-nums">
                {step.num}
              </span>
              <div>
                <h3 className="text-[13.5px] font-medium text-[#e2e8f0]">{step.title}</h3>
                <p className="text-[12.5px] text-[#7c8ca1]">{step.desc}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleStep(step.key)}
              className="btn-workspace btn-secondary self-start sm:self-center shrink-0"
            >
              {step.action}
              <ArrowRight className="h-3 w-3 text-[#7c8ca1]" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
