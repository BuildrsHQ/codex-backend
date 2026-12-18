import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { githubApi, integrationApi, projectApi } from '../lib/api';
import CustomSelect from './CustomSelect';
import {
  Check, Github, FileText, Code, Layout, Settings, Bot, X, Loader2,
  Folder, Figma, GitBranch, RefreshCw
} from 'lucide-react';

const STEPS = [
  { id: 1, title: 'Product details', subtitle: 'Name and access' },
  { id: 2, title: 'Source', subtitle: 'Code and repository' },
  { id: 3, title: 'Context', subtitle: 'Stack and intelligence' },
  { id: 4, title: 'Review', subtitle: 'Confirm configuration' },
];

const FIXED_TECHNOLOGIES = ['TypeScript', 'React', 'Next.js', 'Python', 'PostgreSQL', 'Tailwind CSS'];

export default function CreateProjectWizard({
  onClose,
  onCreated,
  initialSourceType = 'github',
  demoMode = false,
  focusTargetRef,
  onStepChange,
}) {
  const [currentStep, setCurrentStep] = useState(1);
  const [showConfigurationReady, setShowConfigurationReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [createdProject, setCreatedProject] = useState(null);
  const [githubConnected, setGithubConnected] = useState(null);
  const [githubAccount, setGithubAccount] = useState('');
  const [githubRepos, setGithubRepos] = useState([]);
  const [githubBranches, setGithubBranches] = useState([]);
  const [githubLoading, setGithubLoading] = useState(true);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [githubError, setGithubError] = useState('');
  const [retryingProvisioning, setRetryingProvisioning] = useState(false);
  const [project, setProject] = useState({
    name: '',
    description: '',
    visibility: 'private',
    sourceType: initialSourceType,
    repositoryFullName: '',
    repositoryUrl: '',
    branch: 'main',
    template: 'Full-stack web application',
    technologies: ['TypeScript', 'React', 'Next.js', 'PostgreSQL', 'Tailwind CSS'],
    customTechnology: '',
    customTechnologies: [],
    intelligence: {
      figma: false,
      starterSpec: true,
      aiAgents: true,
    },
  });
  const [showCustomTechnologyInput, setShowCustomTechnologyInput] = useState(false);
  const repoSelectionRef = useRef('');

  const loadGitHubRepositories = useCallback(async (force = false) => {
    if (demoMode) {
      setGithubLoading(false);
      return;
    }
    setGithubLoading(true);
    setGithubError('');
    const options = force ? { forceRefresh: true } : undefined;
    try {
      const status = await integrationApi.github(options);
      const connected = Boolean(status?.connected);
      setGithubConnected(connected);
      setGithubAccount(status?.account || status?.username || '');
      if (!connected) {
        setGithubRepos([]);
        return;
      }
      const data = await githubApi.listRepos({ per_page: 100, sort: 'updated' }, options);
      setGithubRepos(Array.isArray(data?.repositories) ? data.repositories : []);
    } catch (error) {
      setGithubConnected(false);
      setGithubError(error.message || 'Could not load GitHub repositories.');
    } finally {
      setGithubLoading(false);
    }
  }, [demoMode]);

  const loadBranches = async (repo) => {
    if (!repo) return;
    setBranchesLoading(true);
    setGithubBranches([]);
    setGithubError('');
    if (demoMode) {
      setGithubBranches([repo.defaultBranch || 'main']);
      setProject((current) => ({ ...current, branch: repo.defaultBranch || 'main' }));
      setBranchesLoading(false);
      return;
    }
    try {
      const data = await githubApi.getBranches(repo.owner, repo.name);
      const branches = Array.isArray(data?.branches)
        ? data.branches.map((branch) => branch.name || branch)
        : [];
      setGithubBranches(branches);
      setProject((current) => ({
        ...current,
        branch: branches.includes(current.branch)
          ? current.branch
          : (repo.defaultBranch || branches[0] || 'main'),
      }));
    } catch (error) {
      const fallback = repo.defaultBranch ? [repo.defaultBranch] : [];
      setGithubBranches(fallback);
      setGithubError(error.message || 'Could not load repository branches.');
    } finally {
      setBranchesLoading(false);
    }
  };

  useEffect(() => {
    if (demoMode) {
      setGithubConnected(false);
      setGithubLoading(false);
      return undefined;
    }
    loadGitHubRepositories();
  }, [demoMode, loadGitHubRepositories]);

  useEffect(() => {
    if (demoMode) return undefined;
    const projectId = createdProject?.id || createdProject?._id;
    const status = createdProject?.provisioningStatus;
    if (!projectId || !['pending', 'provisioning'].includes(status)) return undefined;

    let active = true;
    let timer;

    const poll = async () => {
      try {
        const response = await projectApi.getProvisioning(projectId, { noCache: true });
        if (!active) return;
        if (response?.project) {
          setCreatedProject((current) => ({ ...current, ...response.project }));
          if (['pending', 'provisioning'].includes(response.project.provisioningStatus)) {
            timer = setTimeout(poll, 2000);
          }
        }
      } catch {
        if (active) timer = setTimeout(poll, 3000);
      }
    };

    timer = setTimeout(poll, 1200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [createdProject?.id, createdProject?._id, createdProject?.provisioningStatus, demoMode]);

  const nextStep = () => setCurrentStep((prev) => Math.min(prev + 1, 4));
  const prevStep = () => setCurrentStep((prev) => Math.max(prev - 1, 1));
  useEffect(() => {
    onStepChange?.(showConfigurationReady ? 5 : currentStep);
  }, [currentStep, onStepChange, showConfigurationReady]);
  const handleFinishReview = async () => {
    setSubmitError('');
    if (!project.name.trim()) {
      setSubmitError('Enter a project name before creating the project.');
      return;
    }
    if (project.sourceType === 'github' && (!project.repositoryFullName || !project.branch.trim())) {
      setSubmitError('Choose a GitHub repository and branch, or choose another source.');
      return;
    }

    setIsSaving(true);
    try {
      if (demoMode) {
        const mockProject = {
          id: `demo-project-${Date.now()}`,
          name: project.name.trim(),
          description: project.description.trim(),
          visibility: project.visibility,
          sourceType: project.sourceType,
          githubRepoName: project.repositoryFullName || '',
          githubRepoUrl: project.repositoryUrl || '',
          defaultBranch: project.branch.trim() || 'main',
          template: project.sourceType === 'template' ? project.template : '',
          technologies: [...project.technologies, ...project.customTechnologies],
          intelligence: project.intelligence,
          provisioningStatus: 'ready',
          provisionedFileCount: 6,
        };
        setCreatedProject(mockProject);
        onCreated?.(mockProject);
        return;
      }
      const response = await projectApi.create({
        name: project.name.trim(),
        description: project.description.trim(),
        visibility: project.visibility,
        sourceType: project.sourceType,
        githubRepoName: project.sourceType === 'github' ? project.repositoryFullName : undefined,
        githubRepoUrl: project.sourceType === 'github' ? project.repositoryUrl : undefined,
        defaultBranch: project.branch.trim() || 'main',
        template: project.sourceType === 'template' ? project.template : '',
        technologies: [...project.technologies, ...project.customTechnologies],
        intelligence: project.intelligence,
      });
      if (!response?.success || !response.project) {
        throw new Error(response?.message || 'The server did not confirm project creation.');
      }
      setCreatedProject(response.project);
      setShowConfigurationReady(true);
    } catch (error) {
      setSubmitError(error.message || 'Could not create the project. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };
  const updateProject = (field, value) => {
    setProject((current) => ({ ...current, [field]: value }));
  };
  const applyRepositoryLanguages = useCallback((languages = []) => {
    const canonical = new Map(FIXED_TECHNOLOGIES.map((tech) => [tech.toLowerCase(), tech]));
    const seen = new Set();
    const known = [];
    const extra = [];
    for (const raw of languages) {
      const name = String(raw || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (canonical.has(key)) known.push(canonical.get(key));
      else extra.push(name);
    }
    setProject((current) => ({ ...current, technologies: known, customTechnologies: extra }));
  }, []);

  const handleRepositoryChange = (fullName) => {
    const repo = githubRepos.find((item) => item.fullName === fullName);
    if (!repo) {
      repoSelectionRef.current = '';
      setProject((current) => ({
        ...current,
        repositoryFullName: '',
        repositoryUrl: '',
        branch: 'main',
      }));
      setGithubBranches([]);
      return;
    }
    repoSelectionRef.current = repo.fullName;
    setProject((current) => ({
      ...current,
      repositoryFullName: repo.fullName,
      repositoryUrl: repo.url,
      branch: repo.defaultBranch || 'main',
      name: current.name.trim() ? current.name : repo.name,
    }));
    // Follow the languages GitHub detects for the repo instead of the wizard's
    // default stack. Primary language is available immediately; the full
    // breakdown (bytes per language) is fetched next and replaces it.
    if (repo.language) applyRepositoryLanguages([repo.language]);
    if (demoMode) {
      setGithubBranches([repo.defaultBranch || 'main']);
      return;
    }
    if (repo.owner && repo.name) {
      githubApi.getLanguages(repo.owner, repo.name)
        .then((data) => {
          const languages = Array.isArray(data?.languages) ? data.languages : [];
          if (languages.length && repoSelectionRef.current === repo.fullName) {
            applyRepositoryLanguages(languages);
          }
        })
        .catch(() => {});
    }
    loadBranches(repo);
  };
  const retryProvisioning = async () => {
    if (demoMode) {
      setCreatedProject((current) => ({ ...current, provisioningStatus: 'ready' }));
      return;
    }
    const projectId = createdProject?.id || createdProject?._id;
    if (!projectId) return;
    setRetryingProvisioning(true);
    setSubmitError('');
    try {
      const response = await projectApi.retryProvisioning(projectId);
      if (response?.project) {
        setCreatedProject((current) => ({ ...current, ...response.project }));
      }
    } catch (error) {
      setSubmitError(error.message || 'Could not start project setup.');
    } finally {
      setRetryingProvisioning(false);
    }
  };
  const toggleTechnology = (technology) => {
    setProject((current) => ({
      ...current,
      technologies: current.technologies.includes(technology)
        ? current.technologies.filter((item) => item !== technology)
        : [...current.technologies, technology],
    }));
  };
  const addCustomTechnology = () => {
    const technology = project.customTechnology.trim();
    if (!technology || project.customTechnologies.includes(technology)) return;
    setProject((current) => ({
      ...current,
      customTechnologies: [...current.customTechnologies, technology],
      customTechnology: '',
    }));
  };
  const toggleIntelligence = (setting) => {
    setProject((current) => ({
      ...current,
      intelligence: {
        ...current.intelligence,
        [setting]: !current.intelligence[setting],
      },
    }));
  };
  const projectName = project.name.trim() || 'Untitled project';
  const sourceLabel = {
    scratch: 'Start from scratch',
    github: 'GitHub repository',
    template: 'Template',
  }[project.sourceType];
  const selectedTechnologies = [...project.technologies, ...project.customTechnologies];
  const accessLabel = project.visibility === 'private' ? 'Private' : 'Public';
  const provisioningStatus = createdProject?.provisioningStatus || 'pending';
  const provisioningBusy = ['pending', 'provisioning'].includes(provisioningStatus);
  const provisioningReady = provisioningStatus === 'ready';
  const provisioningFailed = provisioningStatus === 'failed';
  const provisioningNotStarted = provisioningStatus === 'not_started';
  const provisioningLabel = {
    not_started: 'Not started',
    pending: 'Queued',
    provisioning: 'Preparing files',
    ready: 'Ready',
    failed: 'Needs attention',
  }[provisioningStatus] || provisioningStatus;

  return (
    <div className="min-h-screen bg-[#0b0f17] text-[#e2e8f0] flex flex-col">
      {/* Uniform Sticky Header */}
      <header className="workspace-header">
        <div>
          <h1 className="workspace-title">Add new project</h1>
          <p className="workspace-subtitle mt-0.5">
            Set up the shared context your team and AI agents will build from.
          </p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} className="btn-workspace btn-secondary">
            Cancel
          </button>
        )}
      </header>

      <div className="mx-auto w-full max-w-[1040px] flex-1 flex flex-col px-5 sm:px-6 py-5">
      {/* Hairline Segmented Stepper */}
      <div className="mb-5 grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0f1521] overflow-hidden">
        {STEPS.map((step) => {
          const isActive = currentStep === step.id;
          const isCompleted = currentStep > step.id;

          return (
            <div
              key={step.id}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 transition-colors ${
                isActive ? 'bg-white/[0.05]' : isCompleted ? '' : 'opacity-55'
              }`}
            >
              <span className={`font-mono text-[11px] font-semibold tabular-nums ${
                isCompleted ? 'text-[#56e5a9]' : isActive ? 'text-[#12dce5]' : 'text-[#64748b]'
              }`}>
                {isCompleted ? '✓' : `0${step.id}`}
              </span>
              <div className="flex flex-col min-w-0">
                <span className={`text-[12px] font-medium truncate ${isActive || isCompleted ? 'text-[#f8fafc]' : 'text-[#94a3b8]'}`}>
                  {step.title}
                </span>
                <span className="text-[10.5px] text-[#64748b] truncate">{step.subtitle}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 rounded-lg border border-white/[0.08] bg-[#0f1521] p-5 sm:p-6 relative overflow-hidden flex flex-col">

        {/* Step 1: Product Details */}
        {currentStep === 1 && (
          <div className="flex-1 flex flex-col">
            <div className="mb-5 pb-4 border-b border-white/[0.07]">
              <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">Product details</h2>
              <p className="mt-0.5 text-[12.5px] text-[#7c8ca1]">Give the project a clear identity and decide who can discover it.</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-7">
              {/* Left Column */}
              <div className="space-y-5">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#e2e8f0]">Project name *</label>
                  <input
                    type="text"
                    value={project.name}
                    onChange={(event) => updateProject('name', event.target.value)}
                    placeholder="e.g. acme customer portal"
                    aria-label="Project name"
                    className="w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 py-2 text-[13px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                  />
                  <p className="mt-1.5 text-[11.5px] text-[#64748b]">Appears across tasks, specs, agents, and connected tools.</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#e2e8f0]">Description</label>
                  <textarea
                    rows="3"
                    value={project.description}
                    onChange={(event) => updateProject('description', event.target.value)}
                    placeholder="A unified customer workspace for onboarding, billing, support, and administration."
                    aria-label="Project description"
                    className="w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 py-2 text-[13px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none resize-none"
                  />
                  <p className="mt-1.5 text-[11.5px] text-[#64748b]">Optional — describe the product surface this project owns.</p>
                </div>
              </div>

              {/* Right Column */}
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[#e2e8f0]">Access</label>
                <p className="mb-3.5 text-[11.5px] text-[#64748b]">Visibility preference for this project. Workspace sharing can be configured separately.</p>

                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.08] bg-[#080c13]">
                  {/* Private Option */}
                  <button
                    type="button"
                    aria-pressed={project.visibility === 'private'}
                    onClick={() => updateProject('visibility', 'private')}
                    className={`flex w-full items-start gap-3 p-3.5 text-left transition ${project.visibility === 'private' ? 'bg-[#12dce5]/[0.06]' : 'hover:bg-white/[0.02]'}`}
                  >
                    <div className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${project.visibility === 'private' ? 'border-[#12dce5]' : 'border-[#475569]'}`}>
                      {project.visibility === 'private' && <div className="h-2 w-2 rounded-full bg-[#12dce5]" />}
                    </div>
                    <div>
                      <h3 className="text-[13px] font-medium text-[#f8fafc]">Private</h3>
                      <p className="text-[11.5px] text-[#7c8ca1]">Only workspace members can access this project</p>
                    </div>
                  </button>
                  {/* Public Option */}
                  <button
                    type="button"
                    aria-pressed={project.visibility === 'public'}
                    onClick={() => updateProject('visibility', 'public')}
                    className={`flex w-full items-start gap-3 p-3.5 text-left transition ${project.visibility === 'public' ? 'bg-[#12dce5]/[0.06]' : 'hover:bg-white/[0.02]'}`}
                  >
                    <div className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${project.visibility === 'public' ? 'border-[#12dce5]' : 'border-[#475569]'}`}>
                      {project.visibility === 'public' && <div className="h-2 w-2 rounded-full bg-[#12dce5]" />}
                    </div>
                    <div>
                      <h3 className="text-[13px] font-medium text-[#f8fafc]">Public</h3>
                      <p className="text-[11.5px] text-[#7c8ca1]">Visible across your organization directory</p>
                    </div>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Source */}
        {currentStep === 2 && (
          <div className="flex-1 flex flex-col">
            <div className="mb-5 pb-4 border-b border-white/[0.07]">
              <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">Choose a source</h2>
              <p className="mt-0.5 text-[12.5px] text-[#7c8ca1]">Define where initial project code comes from. Connections can be updated anytime.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {/* Option 1: Scratch */}
              <div className={`rounded-lg border p-4 flex flex-col transition ${project.sourceType === 'scratch' ? 'border-[#12dce5]/60 bg-[#12dce5]/[0.04]' : 'border-white/[0.08] bg-[#080c13]'}`}>
                <button type="button" aria-pressed={project.sourceType === 'scratch'} onClick={() => updateProject('sourceType', 'scratch')} className="flex w-full items-center justify-between mb-3 text-left">
                  <div className="flex items-center gap-2">
                    <FileText className={`h-4 w-4 ${project.sourceType === 'scratch' ? 'text-[#12dce5]' : 'text-[#64748b]'}`} />
                    <h3 className="text-[13px] font-semibold text-[#f8fafc]">Start from scratch</h3>
                  </div>
                  <div className={`flex h-4 w-4 items-center justify-center rounded-full border ${project.sourceType === 'scratch' ? 'border-[#12dce5]' : 'border-[#475569]'}`}>
                    {project.sourceType === 'scratch' && <div className="h-2 w-2 rounded-full bg-[#12dce5]" />}
                  </div>
                </button>
                <p className="text-[11.5px] text-[#7c8ca1] mb-4">Create an empty workspace and connect code later.</p>
                <div className="mt-auto space-y-2">
                  <label className="text-[11px] font-medium text-[#94a3b8]">Default branch</label>
                  <input type="text" value={project.branch} onChange={(event) => updateProject('branch', event.target.value)} aria-label="Default branch" className="w-full rounded-md border border-white/[0.1] bg-[#0f1521] px-2.5 py-1.5 text-[12.5px] text-white" />
                </div>
              </div>

              {/* Option 2: GitHub (Active) */}
              <div className={`rounded-lg border p-4 flex flex-col transition ${project.sourceType === 'github' ? 'border-[#12dce5]/60 bg-[#12dce5]/[0.04]' : 'border-white/[0.08] bg-[#080c13]'}`}>
                <button type="button" aria-pressed={project.sourceType === 'github'} onClick={() => updateProject('sourceType', 'github')} className="flex w-full items-center justify-between mb-3 text-left">
                  <div className="flex items-center gap-2">
                    <Github className={`h-4 w-4 ${project.sourceType === 'github' ? 'text-[#12dce5]' : 'text-[#64748b]'}`} />
                    <h3 className="text-[13px] font-semibold text-[#f8fafc]">Connect GitHub</h3>
                  </div>
                  <div className={`flex h-4 w-4 items-center justify-center rounded-full border ${project.sourceType === 'github' ? 'border-[#12dce5]' : 'border-[#475569]'}`}>
                    {project.sourceType === 'github' && <div className="h-2 w-2 rounded-full bg-[#12dce5]" />}
                  </div>
                </button>
                <p className="text-[11.5px] text-[#7c8ca1] mb-4">Import a repository from GitHub into the project workspace.</p>
                <div className="mt-auto space-y-3">
                  {githubLoading ? (
                    <div className="flex items-center gap-2 rounded-md border border-white/[0.06] bg-[#0f1521] px-3 py-2 text-[11.5px] text-[#94a3b8]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Loading GitHub account...
                    </div>
                  ) : !githubConnected ? (
                    <div className="space-y-2 rounded-md border border-[#e5b84a]/25 bg-[#e5b84a]/[0.05] px-3 py-2.5">
                      <p className="text-[11.5px] text-[#f0cb75]">GitHub is not connected.</p>
                      {demoMode ? (
                        <button
                          type="button"
                          onClick={() => {
                            setGithubConnected(true);
                            setGithubAccount('acme-demo');
                            setGithubRepos([{
                              id: 'demo-repository',
                              fullName: 'acme/demo-app',
                              name: 'demo-app',
                              url: 'https://github.com/acme/demo-app',
                              defaultBranch: 'main',
                              owner: { login: 'acme' },
                            }]);
                            setGithubError('');
                          }}
                          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#12dce5] hover:underline"
                        >
                          <Github className="h-3.5 w-3.5" /> Connect GitHub
                        </button>
                      ) : (
                        <Link href="/integrations" className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#12dce5] hover:underline">
                          <Github className="h-3.5 w-3.5" /> Connect GitHub
                        </Link>
                      )}
                    </div>
                  ) : (
                    <>
                      <div>
                        <label className="text-[11px] font-medium text-[#94a3b8] block mb-1">Repository *</label>
                        <CustomSelect
                          size="sm"
                          icon={Github}
                          ariaLabel="GitHub repository"
                          value={project.repositoryFullName}
                          onChange={(val) => handleRepositoryChange(val)}
                          placeholder="Select a repository"
                          options={[
                            { value: '', label: 'Select a repository' },
                            ...githubRepos.map((repo) => ({
                              value: repo.fullName,
                              label: repo.fullName,
                              hint: repo.private ? 'private' : undefined,
                            })),
                          ]}
                        />
                        {!githubRepos.length && (
                          <p className="mt-1 text-[11px] text-[#64748b]">No repositories found for this account.</p>
                        )}
                      </div>
                      <div>
                        <label className="text-[11px] font-medium text-[#94a3b8] block mb-1">Branch</label>
                        <CustomSelect
                          size="sm"
                          icon={GitBranch}
                          ariaLabel="GitHub branch"
                          value={project.branch}
                          onChange={(val) => updateProject('branch', val)}
                          disabled={!project.repositoryFullName || branchesLoading}
                          placeholder={branchesLoading ? 'Loading branches...' : 'Select branch'}
                          options={
                            branchesLoading
                              ? [{ value: project.branch, label: 'Loading branches...' }]
                              : [
                                  ...(!githubBranches.includes(project.branch) && project.branch
                                    ? [{ value: project.branch, label: project.branch }]
                                    : []),
                                  ...githubBranches.map((branch) => ({ value: branch, label: branch })),
                                ]
                          }
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-md border border-white/[0.06] bg-[#0f1521] px-2.5 py-1.5">
                        <p className="text-[11px] text-[#94a3b8] truncate">
                          {githubAccount ? `Connected as ${githubAccount}` : 'GitHub connected'}
                        </p>
                        <button type="button" onClick={() => loadGitHubRepositories(true)} className="text-[#64748b] hover:text-white" aria-label="Refresh GitHub repositories">
                          <RefreshCw className="h-3 w-3" />
                        </button>
                      </div>
                      {githubError && (
                        <p role="alert" className="text-[11px] text-[#ff9aa0]">{githubError}</p>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Option 3: Template */}
              <div className={`rounded-lg border p-4 flex flex-col transition ${project.sourceType === 'template' ? 'border-[#12dce5]/60 bg-[#12dce5]/[0.04]' : 'border-white/[0.08] bg-[#080c13]'}`}>
                <button type="button" aria-pressed={project.sourceType === 'template'} onClick={() => updateProject('sourceType', 'template')} className="flex w-full items-center justify-between mb-3 text-left">
                  <div className="flex items-center gap-2">
                    <Layout className={`h-4 w-4 ${project.sourceType === 'template' ? 'text-[#12dce5]' : 'text-[#64748b]'}`} />
                    <h3 className="text-[13px] font-semibold text-[#f8fafc]">Use a template</h3>
                  </div>
                  <div className={`flex h-4 w-4 items-center justify-center rounded-full border ${project.sourceType === 'template' ? 'border-[#12dce5]' : 'border-[#475569]'}`}>
                    {project.sourceType === 'template' && <div className="h-2 w-2 rounded-full bg-[#12dce5]" />}
                  </div>
                </button>
                <p className="text-[11.5px] text-[#7c8ca1] mb-4">Begin with a pre-configured application starter.</p>
                <div className="mt-auto space-y-3">
                  <div>
                    <label className="text-[11px] font-medium text-[#94a3b8] block mb-1">Template</label>
                    <CustomSelect
                      size="sm"
                      ariaLabel="Project template"
                      value={project.template}
                      onChange={(val) => updateProject('template', val)}
                      options={[
                        { value: 'Full-stack web application', label: 'Full-stack web application' },
                        { value: 'TypeScript API Service', label: 'TypeScript API Service' },
                        { value: 'React Native application', label: 'React Native application' },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#94a3b8]">Default branch</label>
                    <input type="text" value={project.branch} onChange={(event) => updateProject('branch', event.target.value)} aria-label="Template default branch" className="w-full rounded-md border border-white/[0.1] bg-[#0f1521] px-2.5 py-1.5 text-[12.5px] text-white mt-1" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Context */}
        {currentStep === 3 && (
          <div className="flex-1 flex flex-col">
            <div className="mb-5 pb-4 border-b border-white/[0.07]">
              <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">Stack &amp; intelligence</h2>
              <p className="mt-0.5 text-[12.5px] text-[#7c8ca1]">Help teammates and agents reason with the right stack and design context.</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Left: Tech Stack */}
              <div>
                <h3 className="text-[13px] font-semibold text-[#f8fafc] mb-1">Technology stack</h3>
                <p className="text-[11.5px] text-[#64748b] mb-3.5">Agents use selected stack tags to tailor specs and generated code.</p>

                <div className="flex flex-wrap gap-2">
                  {FIXED_TECHNOLOGIES.map((tech) => {
                    const isSelected = project.technologies.includes(tech);
                    return (
                      <button
                        type="button"
                        key={tech}
                        aria-pressed={isSelected}
                        onClick={() => toggleTechnology(tech)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition ${
                          isSelected
                            ? 'border-[#12dce5]/50 bg-[#12dce5]/10 text-[#9beef1]'
                            : 'border-white/[0.09] bg-[#080c13] text-[#94a3b8] hover:border-white/[0.2] hover:text-white'
                        }`}
                      >
                        {tech}
                        {isSelected && <Check className="h-3 w-3" />}
                      </button>
                    );
                  })}
                  {project.customTechnologies.map((technology) => (
                    <button
                      key={technology}
                      type="button"
                      aria-pressed="true"
                      onClick={() => setProject((current) => ({
                        ...current,
                        customTechnologies: current.customTechnologies.filter((item) => item !== technology),
                      }))}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#12dce5]/50 bg-[#12dce5]/10 px-2.5 py-1.5 text-[12px] font-medium text-[#9beef1]"
                    >
                      {technology}
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowCustomTechnologyInput((shown) => !shown)}
                    aria-expanded={showCustomTechnologyInput}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#080c13] px-2.5 py-1.5 text-[12px] text-[#94a3b8] hover:border-white/[0.2] hover:text-white"
                  >
                    + Other
                  </button>
                </div>

                {showCustomTechnologyInput && (
                  <form
                    className="mt-3 flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      addCustomTechnology();
                    }}
                  >
                    <input
                      type="text"
                      value={project.customTechnology}
                      onChange={(event) => updateProject('customTechnology', event.target.value)}
                      aria-label="Other language or technology"
                      placeholder="Language or technology"
                      className="min-w-0 flex-1 rounded-md border border-white/[0.1] bg-[#080c13] px-3 py-1.5 text-[12.5px] text-white placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                    />
                    <button type="submit" className="btn-workspace btn-secondary">
                      Add
                    </button>
                  </form>
                )}

                <p className="mt-4 text-[11.5px] text-[#64748b]">
                  {selectedTechnologies.length} {selectedTechnologies.length === 1 ? 'technology' : 'technologies'} selected. Editable anytime in settings.
                </p>
              </div>

              {/* Right: Intelligence Settings */}
              <div>
                <h3 className="text-[13px] font-semibold text-[#f8fafc] mb-1">Intelligence settings</h3>
                <p className="text-[11.5px] text-[#64748b] mb-3.5">Choose context systems prepared on creation.</p>

                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.08] bg-[#080c13]">
                  {/* Setting 1 */}
                  <div className="flex items-center justify-between gap-3 p-3.5">
                    <div>
                      <h4 className="text-[12.5px] font-medium text-[#f8fafc]">Connect Figma context</h4>
                      <p className="text-[11.5px] text-[#7c8ca1]">Keep linked design frames and tokens in agent scope</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={project.intelligence.figma}
                      aria-label="Connect Figma context"
                      onClick={() => toggleIntelligence('figma')}
                      className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${project.intelligence.figma ? 'justify-end bg-[#12dce5]' : 'justify-start bg-[#334155]'}`}
                    >
                      <span className={`h-4 w-4 rounded-full ${project.intelligence.figma ? 'bg-[#070a12]' : 'bg-[#cbd5e1]'}`} />
                    </button>
                  </div>

                  {/* Setting 2 */}
                  <div className="flex items-center justify-between gap-3 p-3.5">
                    <div>
                      <h4 className="text-[12.5px] font-medium text-[#f8fafc]">Generate starter specification</h4>
                      <p className="text-[11.5px] text-[#7c8ca1]">Create an editable contract from your project setup</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={project.intelligence.starterSpec}
                      aria-label="Generate starter specification"
                      onClick={() => toggleIntelligence('starterSpec')}
                      className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${project.intelligence.starterSpec ? 'justify-end bg-[#12dce5]' : 'justify-start bg-[#334155]'}`}
                    >
                      <span className={`h-4 w-4 rounded-full ${project.intelligence.starterSpec ? 'bg-[#070a12]' : 'bg-[#cbd5e1]'}`} />
                    </button>
                  </div>

                  {/* Setting 3 */}
                  <div className="flex items-center justify-between gap-3 p-3.5">
                    <div>
                      <h4 className="text-[12.5px] font-medium text-[#f8fafc]">Prepare AI agent environment</h4>
                      <p className="text-[11.5px] text-[#7c8ca1]">Enable agents to run scoped tasks immediately</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={project.intelligence.aiAgents}
                      aria-label="Prepare AI agent environment"
                      onClick={() => toggleIntelligence('aiAgents')}
                      className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${project.intelligence.aiAgents ? 'justify-end bg-[#12dce5]' : 'justify-start bg-[#334155]'}`}
                    >
                      <span className={`h-4 w-4 rounded-full ${project.intelligence.aiAgents ? 'bg-[#070a12]' : 'bg-[#cbd5e1]'}`} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 4: Review */}
        {currentStep === 4 && (
          <div className="flex-1 flex flex-col">
            <div className="mb-5 pb-4 border-b border-white/[0.07]">
              <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">Review configuration</h2>
              <p className="mt-0.5 text-[12.5px] text-[#7c8ca1]">Confirm your settings before creating the project.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-px overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.07] mb-5">
              {/* Product Details Summary */}
              <div className="bg-[#080c13] p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-[12px] font-semibold text-[#f8fafc]">Product details</h3>
                  <button type="button" onClick={() => setCurrentStep(1)} className="text-[11.5px] text-[#12dce5] hover:underline">Edit</button>
                </div>
                <div className="space-y-2 text-[12px]">
                  <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Name</span><span className="break-words text-[#e2e8f0]">{projectName}</span></div>
                  <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Description</span><span className="break-words text-[#94a3b8]">{project.description || 'None'}</span></div>
                  <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Access</span><span className="text-[#12dce5]">{accessLabel}</span></div>
                </div>
              </div>

              {/* Source Summary */}
              <div className="bg-[#080c13] p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-[12px] font-semibold text-[#f8fafc]">Source</h3>
                  <button type="button" onClick={() => setCurrentStep(2)} className="text-[11.5px] text-[#12dce5] hover:underline">Edit</button>
                </div>
                <div className="space-y-2 text-[12px]">
                  <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Connection</span><span className="text-[#12dce5]">{sourceLabel}</span></div>
                  {project.sourceType === 'github' && <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Repository</span><span className="break-all text-[#e2e8f0]">{project.repositoryFullName || 'Not selected'}</span></div>}
                  {project.sourceType === 'template' && <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Template</span><span className="text-[#e2e8f0]">{project.template}</span></div>}
                  <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Branch</span><span className="font-mono text-[#e2e8f0]">{project.branch || 'main'}</span></div>
                </div>
              </div>

              {/* Stack Summary */}
              <div className="bg-[#080c13] p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-[12px] font-semibold text-[#f8fafc]">Stack</h3>
                  <button type="button" onClick={() => setCurrentStep(3)} className="text-[11.5px] text-[#12dce5] hover:underline">Edit</button>
                </div>
                <div className="space-y-2 text-[12px]">
                  <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Selected</span><span className="text-[#e2e8f0]">{project.technologies.join(' · ') || 'None'}</span></div>
                  <div className="flex"><span className="w-24 shrink-0 text-[#64748b]">Custom</span><span className="text-[#e2e8f0]">{project.customTechnologies.join(' · ') || 'None'}</span></div>
                </div>
              </div>

              {/* Intelligence Summary */}
              <div className="bg-[#080c13] p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-[12px] font-semibold text-[#f8fafc]">Intelligence</h3>
                  <button type="button" onClick={() => setCurrentStep(3)} className="text-[11.5px] text-[#12dce5] hover:underline">Edit</button>
                </div>
                <div className="space-y-2 text-[12px]">
                  <div className="flex"><span className="w-24 text-[#64748b]">Figma</span><span className={project.intelligence.figma ? 'text-[#12dce5]' : 'text-[#64748b]'}>{project.intelligence.figma ? 'Enabled' : 'Disabled'}</span></div>
                  <div className="flex"><span className="w-24 text-[#64748b]">Starter spec</span><span className={project.intelligence.starterSpec ? 'text-[#12dce5]' : 'text-[#64748b]'}>{project.intelligence.starterSpec ? 'Enabled' : 'Disabled'}</span></div>
                  <div className="flex"><span className="w-24 text-[#64748b]">AI agents</span><span className={project.intelligence.aiAgents ? 'text-[#12dce5]' : 'text-[#64748b]'}>{project.intelligence.aiAgents ? 'Enabled' : 'Disabled'}</span></div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="mt-6 flex items-center justify-end gap-2.5 pt-4 border-t border-white/[0.07]">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="btn-workspace btn-secondary"
          >
            Cancel
          </button>
          {currentStep > 1 && (
            <button
              type="button"
              onClick={prevStep}
              disabled={isSaving}
              className="btn-workspace btn-secondary"
            >
              Back
            </button>
          )}
          {currentStep < 4 ? (
            <button
              ref={focusTargetRef}
              type="button"
              onClick={nextStep}
              disabled={isSaving}
              className="btn-workspace btn-primary"
            >
              Next
            </button>
          ) : (
            <button
              ref={focusTargetRef}
              onClick={handleFinishReview}
              type="button"
              disabled={isSaving}
              className="btn-workspace btn-primary"
            >
              {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isSaving ? 'Creating project...' : 'Create project'}
            </button>
          )}
        </div>
        {submitError && (
          <p role="alert" className="mt-3 text-right text-[12px] text-[#ff9aa0]">{submitError}</p>
        )}
      </div>

      {/* Configuration confirmation */}
      {showConfigurationReady && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-lg border border-white/[0.1] bg-[#0e1420] p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2.5">
                <div className={`flex h-7 w-7 items-center justify-center rounded-md ${provisioningReady ? 'bg-[#56e5a9]/15 text-[#56e5a9]' : provisioningFailed ? 'bg-[#ff6b72]/15 text-[#ff9aa0]' : 'bg-[#12dce5]/15 text-[#12dce5]'}`}>
                  {provisioningReady ? <Check className="h-4 w-4" /> : provisioningFailed ? <X className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
                </div>
                <h2 className="text-[15px] font-semibold text-[#f8fafc]">
                  {provisioningReady ? 'Project ready' : provisioningFailed ? 'Setup needs attention' : 'Creating project workspace'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => createdProject ? onCreated?.(createdProject) : setShowConfigurationReady(false)}
                aria-label={createdProject ? 'Open project' : 'Close confirmation'}
                className="text-[#64748b] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 rounded-md border border-white/[0.07] bg-[#080c13] p-3.5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Setup status</h3>
                <span className={`text-[10px] font-medium ${provisioningReady ? 'text-emerald-400' : provisioningFailed ? 'text-rose-400' : 'text-cyan-400'}`}>
                  {provisioningLabel}
                </span>
              </div>
              {provisioningFailed ? (
                <p role="alert" className="text-xs leading-relaxed text-rose-300">
                  {createdProject?.provisioningError || 'The workspace could not be prepared. Retry setup to try again.'}
                </p>
              ) : provisioningNotStarted ? (
                <p className="text-xs leading-relaxed text-zinc-300">
                  Setup has not started yet. Start setup to write the project files into this workspace.
                </p>
              ) : (
                <div className="flex items-center gap-2 text-xs text-zinc-300">
                  {provisioningBusy && <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />}
                  {provisioningBusy
                    ? 'Writing project files into the workspace...'
                    : 'Project files are ready to edit.'}
                  {createdProject?.provisionedFileCount ? ` ${createdProject.provisionedFileCount} files.` : ''}
                </div>
              )}
            </div>

            <div className="mb-5 rounded-md border border-white/[0.07] bg-[#080c13] p-4">
              <h3 className="mb-3 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[#64748b]">Project configuration</h3>
              <div className="space-y-3 text-xs">
                <div className="flex justify-between gap-4"><span className="text-zinc-400">Name</span><span className="text-right font-medium text-white">{createdProject?.name || projectName}</span></div>
                <div className="flex justify-between gap-4"><span className="shrink-0 text-zinc-400">Stack</span><span className="text-right text-white">{selectedTechnologies.join(' · ') || 'None selected'}</span></div>
                {project.sourceType === 'github' && <div className="flex justify-between gap-4"><span className="text-zinc-400">Repository</span><span className="break-all text-right text-white">{createdProject?.githubRepoName || project.repositoryFullName || 'Not selected'}</span></div>}
                <div className="flex justify-between gap-4"><span className="text-zinc-400">Access</span><span className="text-right text-cyan-400">{accessLabel}</span></div>
              </div>
            </div>

            {submitError && (
              <p role="alert" className="mb-4 text-xs text-rose-400">{submitError}</p>
            )}

            <div className="flex justify-end gap-2.5">
              {(provisioningFailed || provisioningNotStarted) && (
                <button
                  onClick={retryProvisioning}
                  disabled={retryingProvisioning}
                  className="btn-workspace btn-secondary"
                >
                  <RefreshCw className={`h-3 w-3 ${retryingProvisioning ? 'animate-spin' : ''}`} />
                  {retryingProvisioning ? 'Starting...' : provisioningNotStarted ? 'Start setup' : 'Retry setup'}
                </button>
              )}
              <button
                ref={focusTargetRef}
                onClick={() => onCreated?.(createdProject)}
                className="btn-workspace btn-primary"
              >
                {provisioningReady ? 'Open project' : provisioningBusy ? 'Continue in background' : 'Open project'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}