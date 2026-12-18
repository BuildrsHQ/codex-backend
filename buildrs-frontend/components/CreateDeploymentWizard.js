import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  FolderGit2,
  GitBranch,
  Globe,
  Info,
  Loader2,
  Plus,
  Rocket,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch, projectApi } from '../lib/api';
import CustomSelect from './CustomSelect';

export const DEPLOY_STRATEGIES = [
  ['bluegreen', 'Blue-green', 'Swap traffic once every replica is healthy'],
  ['canary', 'Canary', 'Observe one replica before the rest roll out'],
];

export const DEPLOY_MEMORY_OPTIONS = [256, 512, 1024, 2048];
export const DEPLOY_CPU_OPTIONS = [0.5, 1, 2];

const CREATE_STEPS = [
  { id: 1, title: 'Source & target', subtitle: 'Repository, branch, URL' },
  { id: 2, title: 'Build & runtime', subtitle: 'Preset, env vars, rollout' },
  { id: 3, title: 'Review & deploy', subtitle: 'Inspect and ship' },
];

export function slugifyDeploymentSubdomain(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

export function frameworkLabelForProject(project) {
  const techs = Array.isArray(project?.technologies) ? project.technologies : [];
  const found = techs.find((t) => /vite|next|react|node|vue|angular|svelte/i.test(String(t)));
  if (found) return /vite/i.test(found) ? 'Vite' : /node/i.test(found) ? 'Node.js' : found;
  if (project?.template) return project.template;
  return 'Node.js';
}

export function parseDeploymentDomains(text) {
  return [
    ...new Set(
      String(text || '')
        .split(/[\s,]+/)
        .map((d) => d.trim().toLowerCase().replace(/\.$/, ''))
        .filter(Boolean)
    ),
  ];
}

export function initialsForName(name) {
  const parts = String(name || 'Deployment').split(/[-_\s]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(name || 'BU').slice(0, 2).toUpperCase() || 'BU';
}

const EMPTY_PROJECTS = [];

export default function CreateDeploymentWizard({
  onClose,
  onDeployed,
  defaultProjectId = '',
  initialProjects = EMPTY_PROJECTS,
}) {
  const [step, setStep] = useState(1);
  const [projects, setProjects] = useState(initialProjects);
  const [projectsLoading, setProjectsLoading] = useState(!initialProjects.length);
  const [projectSearch, setProjectSearch] = useState('');

  const [selectedProjectId, setSelectedProjectId] = useState(defaultProjectId);
  const [branch, setBranch] = useState('main');
  const [environment, setEnvironment] = useState('Production');
  const [subdomain, setSubdomain] = useState('');
  const [framework, setFramework] = useState('Vite');
  const [rootDir, setRootDir] = useState('./');
  const [buildCommand, setBuildCommand] = useState('pnpm build');
  const [outputDir, setOutputDir] = useState('dist');
  const [envVars, setEnvVars] = useState([]);
  const [strategy, setStrategy] = useState('bluegreen');
  const [replicaMin, setReplicaMin] = useState(1);
  const [replicaMax, setReplicaMax] = useState(1);
  const [memoryMb, setMemoryMb] = useState(512);
  const [cpus, setCpus] = useState(1);
  const [preDeploy, setPreDeploy] = useState('');
  const [postDeploy, setPostDeploy] = useState('');
  const [domainsText, setDomainsText] = useState('');

  const [deploying, setDeploying] = useState(false);
  const [error, setError] = useState('');

  const applyProjectDefaults = useCallback((proj) => {
    if (!proj) return;
    setSelectedProjectId(String(proj._id || proj.id));
    setSubdomain(slugifyDeploymentSubdomain(proj.name));
    setBranch(proj.defaultBranch || 'main');
    setFramework(frameworkLabelForProject(proj));
    setError('');
  }, []);

  useEffect(() => {
    if (Array.isArray(initialProjects) && initialProjects.length > 0) {
      setProjects(initialProjects);
      setProjectsLoading(false);
      const target = defaultProjectId
        ? initialProjects.find((p) => String(p._id || p.id) === String(defaultProjectId))
        : initialProjects[0];
      if (target) applyProjectDefaults(target);
      return undefined;
    }

    let active = true;
    setProjectsLoading(true);
    projectApi.list()
      .then((data) => {
        if (!active) return;
        const list = Array.isArray(data?.projects) ? data.projects : [];
        setProjects(list);
        if (list.length) {
          const match = defaultProjectId
            ? list.find((p) => String(p._id || p.id) === String(defaultProjectId))
            : null;
          applyProjectDefaults(match || list[0]);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.data?.message || err?.message || 'Failed to load projects.');
      })
      .finally(() => {
        if (active) setProjectsLoading(false);
      });
    return () => { active = false; };
  }, [initialProjects, defaultProjectId, applyProjectDefaults]);

  const selectedProject = useMemo(
    () => projects.find((p) => String(p._id || p.id) === String(selectedProjectId)) || null,
    [projects, selectedProjectId]
  );

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) =>
      [p.name, p.description, p.githubRepoName].filter(Boolean).join(' ').toLowerCase().includes(q)
    );
  }, [projects, projectSearch]);

  const branchOptions = useMemo(() => {
    const base = ['main', 'master', 'develop', 'staging'];
    const projBranch = selectedProject?.defaultBranch;
    const all = projBranch && !base.includes(projBranch) ? [projBranch, ...base] : base;
    return all.map((b) => ({ value: b, label: b, icon: GitBranch }));
  }, [selectedProject?.defaultBranch]);

  const configuredEnvCount = envVars.filter((e) => e.key.trim()).length;
  const parsedDomains = useMemo(() => parseDeploymentDomains(domainsText), [domainsText]);
  const effectiveSubdomain = slugifyDeploymentSubdomain(subdomain) || 'your-app';
  const activeStepMeta = CREATE_STEPS.find((s) => s.id === step) || CREATE_STEPS[0];

  const handleNext = () => {
    setError('');
    if (step === 1) {
      if (!selectedProject) {
        setError('Select a repository or project before continuing.');
        return;
      }
      if (slugifyDeploymentSubdomain(subdomain).length < 2) {
        setError('Subdomain must be at least 2 characters.');
        return;
      }
    }
    setStep((prev) => Math.min(prev + 1, 3));
  };

  const submitDeploy = async () => {
    if (!selectedProject) {
      setError('Select a repository to deploy.');
      return;
    }
    const sub = slugifyDeploymentSubdomain(subdomain);
    if (sub.length < 2) {
      setError('Subdomain must be at least 2 characters.');
      return;
    }
    setDeploying(true);
    setError('');
    try {
      const projectFiles = await projectApi.listProjectFiles(selectedProject._id || selectedProject.id);
      const projectFileArray = Array.isArray(projectFiles?.files)
        ? projectFiles.files
        : (Array.isArray(projectFiles) ? projectFiles : []);
      if (!projectFileArray.length) {
        setError('Project has no files to deploy yet. Add files in the editor first.');
        return;
      }
      const cleanEnv = envVars
        .map((e) => ({ key: String(e.key || '').trim(), value: e.value || '', secret: Boolean(e.secret) }))
        .filter((e) => e.key);
      const data = await apiFetch('/api/deployments', {
        method: 'POST',
        body: JSON.stringify({
          projectId: selectedProject._id || selectedProject.id,
          companyId: selectedProject.workspaceId || undefined,
          subdomain: sub,
          source: 'project',
          branch,
          environment,
          framework,
          buildCommand,
          rootDirectory: rootDir,
          outputDirectory: outputDir,
          env: cleanEnv.length ? cleanEnv : undefined,
          files: projectFileArray,
          strategy,
          resources: { memoryMb, cpus },
          scaling: { min: replicaMin, max: replicaMax, desired: replicaMin },
          hooks: { preDeploy: preDeploy.trim() || null, postDeploy: postDeploy.trim() || null },
          customDomains: parsedDomains,
        }),
      });
      if (data?.deployment) {
        onDeployed?.(data.deployment);
      }
    } catch (err) {
      setError(err?.data?.error || err?.data?.message || err?.message || 'Deployment failed.');
    } finally {
      setDeploying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0b0f17] text-[#e2e8f0] flex flex-col">
      {/* Uniform Sticky Header */}
      <header className="workspace-header">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="workspace-title">Create deployment</h1>
            {selectedProject && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0f1521] px-2 py-0.5 font-mono text-[11px] text-[#cbd5e1]">
                <FolderGit2 className="h-3 w-3 text-[#12dce5]" />
                {selectedProject.name}
              </span>
            )}
          </div>
          <p className="workspace-subtitle mt-0.5">
            {activeStepMeta.subtitle} — configure repository source, runtime preset, environment variables, and rollout rules.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            disabled={deploying}
            className="btn-workspace btn-secondary shrink-0"
          >
            Cancel
          </button>
        )}
      </header>

      <div className="mx-auto w-full max-w-[1040px] flex-1 flex flex-col px-5 sm:px-6 py-5">
        {/* Hairline 3-Step Segmented Stepper */}
        <div className="mb-5 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0f1521] overflow-hidden">
          {CREATE_STEPS.map((item) => {
            const isActive = step === item.id;
            const isCompleted = step > item.id;
            const canClick = item.id < step || (item.id === 2 && Boolean(selectedProject));
            return (
              <button
                key={item.id}
                type="button"
                disabled={!canClick || deploying}
                onClick={() => canClick && setStep(item.id)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors ${
                  isActive ? 'bg-white/[0.05]' : isCompleted ? 'hover:bg-white/[0.03]' : 'opacity-60'
                } ${canClick && !deploying ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span className={`font-mono text-[11px] font-semibold tabular-nums ${
                  isCompleted ? 'text-[#56e5a9]' : isActive ? 'text-[#12dce5]' : 'text-[#64748b]'
                }`}>
                  {isCompleted ? '✓' : `0${item.id}`}
                </span>
                <div className="flex flex-col min-w-0">
                  <span className={`text-[12px] font-medium truncate ${isActive || isCompleted ? 'text-[#f8fafc]' : 'text-[#94a3b8]'}`}>
                    {item.title}
                  </span>
                  <span className="text-[10.5px] text-[#64748b] truncate">{item.subtitle}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Main Screen Container */}
        <div className="flex-1 rounded-lg border border-white/[0.08] bg-[#0f1521] p-5 sm:p-6 flex flex-col">
          {/* Step 1: Source & Target */}
          {step === 1 && (
            <div className="flex-1 flex flex-col">
              <div className="mb-5 pb-4 border-b border-white/[0.07]">
                <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">Select repository & destination</h2>
                <p className="mt-0.5 text-[12.5px] text-[#7c8ca1]">Choose which BuildrsHQ project to deploy and bind its target environment and URL.</p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] gap-6">
                {/* Project / Repository Picker */}
                <div className="flex flex-col min-w-0">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-[#e2e8f0]">Project repository</span>
                    {projects.length > 0 && (
                      <span className="font-mono text-[11px] text-[#64748b]">{projects.length} available</span>
                    )}
                  </div>

                  {projects.length > 4 && (
                    <div className="mb-2.5 flex items-center gap-2 rounded-md border border-white/[0.1] bg-[#080c13] px-2.5 py-1.5">
                      <Search className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
                      <input
                        type="search"
                        value={projectSearch}
                        onChange={(e) => setProjectSearch(e.target.value)}
                        placeholder="Filter projects…"
                        className="w-full border-0 bg-transparent text-[12px] text-[#f1f5f9] placeholder-[#64748b] focus:outline-none"
                      />
                    </div>
                  )}

                  {projectsLoading ? (
                    <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#080c13] p-4 text-[12.5px] text-[#94a3b8]">
                      <Loader2 className="h-4 w-4 animate-spin text-[#12dce5]" />
                      Loading projects…
                    </div>
                  ) : projects.length === 0 ? (
                    <div className="rounded-lg border border-white/[0.08] bg-[#080c13] p-5 text-[12.5px] text-[#94a3b8]">
                      <p className="mb-2">No projects found yet. Create a project first before deploying it.</p>
                      <Link href="/projects" className="text-[12px] font-medium text-[#12dce5] hover:underline">
                        Go to Projects
                      </Link>
                    </div>
                  ) : filteredProjects.length === 0 ? (
                    <div className="rounded-lg border border-white/[0.08] bg-[#080c13] p-4 text-[12px] text-[#64748b]">
                      No projects match &ldquo;{projectSearch}&rdquo;.
                    </div>
                  ) : (
                    <div className="max-h-[360px] space-y-2 overflow-y-auto pr-0.5">
                      {filteredProjects.map((proj) => {
                        const id = String(proj._id || proj.id);
                        const active = id === String(selectedProjectId);
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => applyProjectDefaults(proj)}
                            className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left transition ${
                              active
                                ? 'border-[#12dce5]/60 bg-[#12dce5]/[0.05]'
                                : 'border-white/[0.08] bg-[#080c13] hover:border-white/[0.18]'
                            }`}
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#0f1521] font-mono text-[11px] font-semibold text-[#12dce5]">
                              {initialsForName(proj.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-semibold text-[#f8fafc]">{proj.name}</div>
                              <div className="truncate text-[11.5px] text-[#7c8ca1]">
                                {proj.githubRepoName || proj.description || 'BuildrsHQ workspace project'}
                              </div>
                            </div>
                            <span className="shrink-0 rounded border border-white/[0.08] bg-[#0f1521] px-2 py-0.5 font-mono text-[10.5px] text-[#94a3b8]">
                              {frameworkLabelForProject(proj)}
                            </span>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                active ? 'border-[#12dce5]' : 'border-[#475569]'
                              }`}
                            >
                              {active && <span className="h-2 w-2 rounded-full bg-[#12dce5]" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Target Configuration Panel */}
                <div className="rounded-lg border border-white/[0.08] bg-[#080c13] p-4 space-y-4">
                  <div>
                    <h3 className="text-[13px] font-semibold text-[#f8fafc]">Target configuration</h3>
                    <p className="mt-0.5 text-[11.5px] text-[#7c8ca1]">Set the tracked branch, tier, and public subdomain.</p>
                  </div>

                  <div>
                    <label htmlFor="create-deploy-branch" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Branch</label>
                    <CustomSelect
                      id="create-deploy-branch"
                      ariaLabel="Branch"
                      value={branch}
                      onChange={setBranch}
                      options={branchOptions}
                      icon={GitBranch}
                    />
                  </div>

                  <div>
                    <span className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Environment</span>
                    <div className="grid grid-cols-2 gap-2">
                      {['Production', 'Preview'].map((env) => {
                        const active = environment === env;
                        return (
                          <button
                            key={env}
                            type="button"
                            onClick={() => setEnvironment(env)}
                            className={`h-[34px] rounded-md border text-[12.5px] font-medium transition ${
                              active
                                ? 'border-[#12dce5]/60 bg-[#12dce5]/[0.08] text-[#f8fafc]'
                                : 'border-white/[0.1] bg-[#0f1521] text-[#94a3b8] hover:border-white/[0.2] hover:text-white'
                            }`}
                          >
                            {env}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="create-deploy-subdomain" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">
                      Subdomain <span className="text-[#12dce5]">*</span>
                    </label>
                    <div className="flex items-stretch overflow-hidden rounded-md border border-white/[0.1] bg-[#0f1521] focus-within:border-[#12dce5]/60">
                      <input
                        id="create-deploy-subdomain"
                        type="text"
                        value={subdomain}
                        onChange={(e) => setSubdomain(slugifyDeploymentSubdomain(e.target.value))}
                        placeholder="my-app"
                        className="min-w-0 flex-1 border-0 bg-transparent px-3 py-2 text-[12.5px] text-[#f8fafc] placeholder-[#64748b] focus:outline-none"
                      />
                      <span className="flex items-center border-l border-white/[0.08] bg-[#080c13] px-2.5 font-mono text-[11px] text-[#7c8ca1]">
                        .buildrshq.dev
                      </span>
                    </div>
                    <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-[#64748b]">
                      <Globe className="h-3 w-3 text-[#12dce5]" />
                      https://{effectiveSubdomain}.buildrshq.dev
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Step 2: Build & Runtime */}
          {step === 2 && (
            <div className="flex-1 flex flex-col space-y-6">
              <div className="pb-4 border-b border-white/[0.07]">
                <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">Build settings & runtime</h2>
                <p className="mt-0.5 text-[12.5px] text-[#7c8ca1]">Adjust framework detection, encrypted environment variables, compute limits, and rollout hooks.</p>
              </div>

              {/* Build Preset 2x2 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="create-deploy-fw" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Framework preset</label>
                  <CustomSelect
                    id="create-deploy-fw"
                    ariaLabel="Framework preset"
                    value={framework}
                    onChange={setFramework}
                    options={['Vite', 'Next.js', 'React', 'Node.js', 'Static', 'Docker'].map((f) => ({ value: f, label: f }))}
                  />
                </div>
                <div>
                  <label htmlFor="create-deploy-root" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Root directory</label>
                  <input
                    id="create-deploy-root"
                    type="text"
                    value={rootDir}
                    onChange={(e) => setRootDir(e.target.value)}
                    className="h-[34px] w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 text-[12.5px] text-[#f8fafc] focus:border-[#12dce5]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="create-deploy-build" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Build command</label>
                  <CustomSelect
                    id="create-deploy-build"
                    ariaLabel="Build command"
                    value={buildCommand}
                    onChange={setBuildCommand}
                    options={['pnpm build', 'npm run build', 'yarn build', 'npm run dev'].map((c) => ({ value: c, label: c }))}
                  />
                </div>
                <div>
                  <label htmlFor="create-deploy-out" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Output directory</label>
                  <input
                    id="create-deploy-out"
                    type="text"
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    className="h-[34px] w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 text-[12.5px] text-[#f8fafc] focus:border-[#12dce5]/60 focus:outline-none"
                  />
                </div>
              </div>

              {/* Environment Variables */}
              <div className="pt-5 border-t border-white/[0.07]">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#080c13] p-4">
                  <div>
                    <div className="text-[13px] font-semibold text-[#f8fafc]">
                      Environment variables ({configuredEnvCount} configured)
                    </div>
                    <p className="text-[11.5px] text-[#7c8ca1]">
                      Encrypted and injected into {environment.toLowerCase()} builds and containers.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnvVars((prev) => [...prev, { key: '', value: '', secret: false }])}
                    className="btn-workspace btn-secondary"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add variable
                  </button>
                </div>

                {envVars.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {envVars.map((envItem, idx) => (
                      <div key={idx} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto_auto] gap-2 items-center rounded-md border border-white/[0.07] bg-[#080c13] p-2">
                        <input
                          type="text"
                          placeholder="KEY"
                          value={envItem.key}
                          onChange={(ev) => setEnvVars((prev) => prev.map((x, j) => (j === idx ? { ...x, key: ev.target.value } : x)))}
                          className="h-[32px] w-full rounded border border-white/[0.09] bg-[#0f1521] px-2.5 font-mono text-[12px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                        />
                        <input
                          type="text"
                          placeholder="value"
                          value={envItem.value}
                          onChange={(ev) => setEnvVars((prev) => prev.map((x, j) => (j === idx ? { ...x, value: ev.target.value } : x)))}
                          className="h-[32px] w-full rounded border border-white/[0.09] bg-[#0f1521] px-2.5 font-mono text-[12px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                        />
                        <label className="inline-flex items-center gap-1.5 px-2 text-[12px] text-[#94a3b8] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(envItem.secret)}
                            onChange={(ev) => setEnvVars((prev) => prev.map((x, j) => (j === idx ? { ...x, secret: ev.target.checked } : x)))}
                            className="h-3.5 w-3.5 rounded border-white/20 bg-[#0f1521] accent-[#12dce5]"
                          />
                          Secret
                        </label>
                        <button
                          type="button"
                          onClick={() => setEnvVars((prev) => prev.filter((_, j) => j !== idx))}
                          aria-label="Remove variable"
                          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#7c8ca1] hover:bg-white/[0.05] hover:text-[#ff8189]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Rollout Strategy & Compute Limits */}
              <div className="pt-5 border-t border-white/[0.07] space-y-4">
                <div>
                  <span className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Rollout strategy</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {DEPLOY_STRATEGIES.map(([key, label, hint]) => {
                      const active = strategy === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setStrategy(key)}
                          className={`rounded-lg border p-3 text-left transition ${
                            active
                              ? 'border-[#12dce5]/60 bg-[#12dce5]/[0.05]'
                              : 'border-white/[0.08] bg-[#080c13] hover:border-white/[0.18]'
                          }`}
                        >
                          <div className="text-[12.5px] font-semibold text-[#f8fafc]">{label}</div>
                          <div className="mt-0.5 text-[11px] text-[#7c8ca1]">{hint}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                  <div>
                    <label htmlFor="create-deploy-min" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Min replicas</label>
                    <CustomSelect
                      id="create-deploy-min"
                      ariaLabel="Min replicas"
                      value={String(replicaMin)}
                      onChange={(val) => {
                        const v = Number(val);
                        setReplicaMin(v);
                        if (replicaMax < v) setReplicaMax(v);
                      }}
                      options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))}
                    />
                  </div>
                  <div>
                    <label htmlFor="create-deploy-max" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Max replicas</label>
                    <CustomSelect
                      id="create-deploy-max"
                      ariaLabel="Max replicas"
                      value={String(replicaMax)}
                      onChange={(val) => setReplicaMax(Number(val))}
                      options={[1, 2, 3].filter((n) => n >= replicaMin).map((n) => ({ value: String(n), label: String(n) }))}
                    />
                  </div>
                  <div>
                    <label htmlFor="create-deploy-mem" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Memory limit</label>
                    <CustomSelect
                      id="create-deploy-mem"
                      ariaLabel="Memory limit"
                      value={String(memoryMb)}
                      onChange={(val) => setMemoryMb(Number(val))}
                      options={DEPLOY_MEMORY_OPTIONS.map((m) => ({ value: String(m), label: `${m} MB` }))}
                    />
                  </div>
                  <div>
                    <label htmlFor="create-deploy-cpu" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">CPU limit</label>
                    <CustomSelect
                      id="create-deploy-cpu"
                      ariaLabel="CPU limit"
                      value={String(cpus)}
                      onChange={(val) => setCpus(Number(val))}
                      options={DEPLOY_CPU_OPTIONS.map((c) => ({ value: String(c), label: `${c} CPU` }))}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="create-deploy-pre" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Pre-deploy hook</label>
                    <input
                      id="create-deploy-pre"
                      type="text"
                      placeholder="npm run migrate"
                      value={preDeploy}
                      onChange={(e) => setPreDeploy(e.target.value)}
                      className="h-[34px] w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 font-mono text-[12px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                    />
                    <p className="mt-1 text-[11px] text-[#64748b]">Runs once before startup; aborts cutover on non-zero exit.</p>
                  </div>
                  <div>
                    <label htmlFor="create-deploy-post" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Post-deploy hook</label>
                    <input
                      id="create-deploy-post"
                      type="text"
                      placeholder="npm run warm-cache"
                      value={postDeploy}
                      onChange={(e) => setPostDeploy(e.target.value)}
                      className="h-[34px] w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 font-mono text-[12px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                    />
                    <p className="mt-1 text-[11px] text-[#64748b]">Runs after the new release is live; failures are logged only.</p>
                  </div>
                </div>

                <div>
                  <label htmlFor="create-deploy-domains" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Custom domains (optional)</label>
                  <input
                    id="create-deploy-domains"
                    type="text"
                    placeholder="shop.example.com, www.example.com"
                    value={domainsText}
                    onChange={(e) => setDomainsText(e.target.value)}
                    className="h-[34px] w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 font-mono text-[12px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-[#64748b]">Point an A record at this server before deploying; TLS certificates are provisioned automatically.</p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-lg border border-[#12dce5]/20 bg-[#12dce5]/[0.05] px-3.5 py-3 text-[12px] text-[#cbd5e1]">
                <Info className="h-4 w-4 shrink-0 text-[#12dce5] mt-0.5" />
                <span>Recommended preset selected for <strong className="text-white">{framework}</strong>. You can customize commands or hooks anytime.</span>
              </div>
            </div>
          )}

          {/* Step 3: Review & Deploy */}
          {step === 3 && selectedProject && (
            <div className="flex-1 flex flex-col">
              <div className="mb-5 pb-4 border-b border-white/[0.07]">
                <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">Review deployment configuration</h2>
                <p className="mt-0.5 text-[12.5px] text-[#7c8ca1]">Confirm source, build runtime, and rollout limits before triggering the live build.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-px overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.07] mb-5">
                <div className="bg-[#080c13] p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-[12px] font-semibold text-[#f8fafc]">Source & target</h3>
                    <button type="button" onClick={() => setStep(1)} className="text-[11.5px] text-[#12dce5] hover:underline">Edit</button>
                  </div>
                  <div className="space-y-2 text-[12px]">
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Project</span><span className="text-[#e2e8f0] font-medium">{selectedProject.name}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Branch</span><span className="font-mono text-[#e2e8f0]">{branch}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Environment</span><span className="text-[#12dce5]">{environment}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">URL</span><span className="font-mono text-[#56e5a9] break-all">https://{effectiveSubdomain}.buildrshq.dev</span></div>
                  </div>
                </div>

                <div className="bg-[#080c13] p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-[12px] font-semibold text-[#f8fafc]">Build & environment</h3>
                    <button type="button" onClick={() => setStep(2)} className="text-[11.5px] text-[#12dce5] hover:underline">Edit</button>
                  </div>
                  <div className="space-y-2 text-[12px]">
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Framework</span><span className="text-[#e2e8f0]">{framework}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Root dir</span><span className="font-mono text-[#e2e8f0]">{rootDir}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Build cmd</span><span className="font-mono text-[#e2e8f0]">{buildCommand}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Env vars</span><span className="text-[#e2e8f0]">{configuredEnvCount} configured</span></div>
                  </div>
                </div>

                <div className="bg-[#080c13] p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-[12px] font-semibold text-[#f8fafc]">Rollout & compute</h3>
                    <button type="button" onClick={() => setStep(2)} className="text-[11.5px] text-[#12dce5] hover:underline">Edit</button>
                  </div>
                  <div className="space-y-2 text-[12px]">
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Strategy</span><span className="text-[#e2e8f0]">{strategy === 'canary' ? 'Canary' : 'Blue-green'}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Replicas</span><span className="font-mono text-[#e2e8f0]">{replicaMin} to {replicaMax}</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Resources</span><span className="font-mono text-[#e2e8f0]">{memoryMb} MB · {cpus} CPU</span></div>
                    <div className="flex"><span className="w-28 shrink-0 text-[#64748b]">Domains</span><span className="text-[#e2e8f0] break-all">{parsedDomains.join(', ') || 'None'}</span></div>
                  </div>
                </div>

                <div className="bg-[#080c13] p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-[12px] font-semibold text-[#f8fafc]">Execution pipeline</h3>
                    <span className="font-mono text-[10.5px] text-[#64748b]">iad1</span>
                  </div>
                  <ul className="space-y-2 text-[12px] text-[#94a3b8]">
                    <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-[#56e5a9]" /> Sync workspace files & encrypted env vars</li>
                    <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-[#56e5a9]" /> Run pre-deploy hook & container build</li>
                    <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-[#56e5a9]" /> Route traffic after health check passes</li>
                  </ul>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-lg border border-[#12dce5]/20 bg-[#12dce5]/[0.05] px-3.5 py-3 text-[12px] text-[#cbd5e1]">
                <Info className="h-4 w-4 shrink-0 text-[#12dce5] mt-0.5" />
                <span>Build logs and live container telemetry will open automatically as soon as this deployment starts.</span>
              </div>
            </div>
          )}

          {error && (
            <div role="alert" className="mt-4 rounded-md border border-[#ff8189]/30 bg-[#ff8189]/[0.07] px-3.5 py-2.5 text-[12.5px] text-[#ff9fa6]">
              {error}
            </div>
          )}

          {/* Footer Controls */}
          <div className="mt-6 flex items-center justify-between gap-2.5 pt-4 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={onClose}
              disabled={deploying}
              className="btn-workspace btn-secondary"
            >
              Cancel
            </button>
            <div className="flex items-center gap-2.5">
              {step > 1 && (
                <button
                  type="button"
                  onClick={() => setStep((prev) => prev - 1)}
                  disabled={deploying}
                  className="btn-workspace btn-secondary"
                >
                  Back
                </button>
              )}
              {step < 3 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={step === 1 && !selectedProject}
                  className="btn-workspace btn-primary"
                >
                  Next
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submitDeploy}
                  disabled={deploying || !selectedProject}
                  className="btn-workspace btn-primary"
                >
                  {deploying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />}
                  {deploying ? 'Deploying…' : 'Deploy now'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
