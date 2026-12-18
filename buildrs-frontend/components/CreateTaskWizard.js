import { useMemo, useState } from 'react';
import {
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  FileCode2,
  FolderGit2,
  GitBranch,
  Loader2,
  UserRound,
  X,
} from 'lucide-react';
import { agentApi, projectApi } from '../lib/api';
import FigmaFramePicker, { EMPTY_FIGMA_LINK } from './figma/FigmaFramePicker';
import BrandIcon from './BrandIcon';
import CustomSelect, { CustomMultiSelect } from './CustomSelect';

const STATUS_OPTIONS = [
  { value: 'backlog', label: 'To do', dot: '#94a3b8' },
  { value: 'in_progress', label: 'In progress', dot: '#12dce5' },
  { value: 'in_review', label: 'Review', dot: '#e5b84a' },
  { value: 'blocked', label: 'Blocked', dot: '#ff8189' },
  { value: 'done', label: 'Done', dot: '#56e5a9' },
];

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low', dot: '#56e5a9' },
  { value: 'medium', label: 'Medium', dot: '#e5b84a' },
  { value: 'high', label: 'High', dot: '#fb923c' },
  { value: 'critical', label: 'Critical', dot: '#ff8189' },
  { value: 'urgent', label: 'Urgent', dot: '#ef4444' },
];

const TASK_TYPE_OPTIONS = [
  { value: 'local', label: 'Local BuildrsHQ' },
  { value: 'github', label: 'GitHub issue' },
  { value: 'gitlab', label: 'GitLab issue' },
];

const LABEL_TONES = [
  'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#9aeef2]',
  'border-[#56e5a9]/30 bg-[#56e5a9]/10 text-[#56e5a9]',
  'border-[#e5b84a]/30 bg-[#e5b84a]/10 text-[#e5b84a]',
];

function getId(value) {
  return String(value?._id || value?.id || value || '');
}

const EMPTY_ARRAY = [];

export default function CreateTaskWizard({
  onClose,
  onCreated,
  companyId,
  user,
  projects = EMPTY_ARRAY,
  projectsLoading = false,
  specs = EMPTY_ARRAY,
  projectsError = '',
  defaultProjectId = '',
  defaultFigma = null,
  demoMode = false,
  focusTargetRef,
}) {
  const [task, setTask] = useState({
    title: defaultFigma?.nodeName ? `Implement ${defaultFigma.nodeName}` : '',
    description: '',
    taskType: 'local',
    status: 'backlog',
    priority: 'medium',
    dueDate: '',
    projectId: defaultProjectId,
    specIds: [],
    figma: { ...EMPTY_FIGMA_LINK, ...(defaultFigma || {}) },
    labels: [],
    labelInput: '',
    assignToMe: true,
    delegateToAgent: false,
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const updateTask = (field, value) => {
    setTask((current) => ({ ...current, [field]: value }));
  };

  const selectedProject = projects.find((project) => getId(project) === task.projectId);
  const projectSpecs = useMemo(
    () => (task.projectId
      ? specs.filter((spec) => String(spec.projectId?._id || spec.projectId || spec.project?._id || spec.project) === task.projectId)
      : []),
    [specs, task.projectId]
  );

  const readinessItems = [
    { label: 'Project selected', done: Boolean(task.projectId) },
    { label: 'Status and priority set', done: Boolean(task.status && task.priority) },
    { label: 'Assignee selected', done: Boolean(task.assignToMe) },
    { label: 'Task title added', done: Boolean(task.title.trim()) },
    { label: 'Description added', done: Boolean(task.description.trim()), optional: true },
    { label: 'Due date selected', done: Boolean(task.dueDate), optional: true },
  ];
  const readinessCount = readinessItems.filter((item) => item.done).length;
  const readinessPercent = Math.round((readinessCount / readinessItems.length) * 100);
  const userName = user?.fullName || user?.name || 'You';

  const addLabel = (event) => {
    event?.preventDefault?.();
    const label = task.labelInput.trim();
    if (!label || task.labels.some((item) => item.toLowerCase() === label.toLowerCase())) {
      updateTask('labelInput', '');
      return;
    }
    setTask((current) => ({ ...current, labels: [...current.labels, label], labelInput: '' }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const title = task.title.trim();
    if (!title) {
      setError('Enter a task title before creating the task.');
      return;
    }
    if (!task.projectId) {
      setError('Select a project before creating the task.');
      return;
    }
    if (!task.assignToMe) {
      setError('Select an assignee before creating the task.');
      return;
    }
    const taskWorkspaceId = companyId || selectedProject?.workspaceId || selectedProject?.companyId || null;

    setSubmitting(true);
    setError('');
    try {
      const taskData = {
        title,
        description: task.description.trim(),
        taskType: task.taskType,
        status: task.status,
        priority: task.priority,
        dueDate: task.dueDate || null,
        projectId: task.projectId || null,
        companyId: taskWorkspaceId,
        specIds: task.specIds,
        figmaFileKey: task.figma.fileKey || null,
        figmaFileName: task.figma.fileName || null,
        figmaNodeId: task.figma.nodeId || null,
        figmaNodeName: task.figma.nodeName || null,
        labels: task.labels,
        assignToMe: task.assignToMe,
      };
      const result = demoMode
        ? { success: true, task: { ...taskData, id: `demo-task-${Date.now()}` } }
        : await projectApi.createTask(taskData);
      if (result.success === false || !result.task) {
        throw new Error(result.message || 'The task could not be created.');
      }

      let delegationError = '';
      let delegationResult = null;
      if (task.delegateToAgent) {
        if (demoMode) {
          delegationResult = {
            success: true,
            execution: { _id: `demo-execution-${Date.now()}` },
            agentBranch: 'agent/demo-task',
          };
        } else {
          try {
            delegationResult = await agentApi.delegate({
              taskId: getId(result.task),
              workspaceId: taskWorkspaceId,
              specIds: task.specIds,
            });
            if (delegationResult.success === false) {
              throw new Error(delegationResult.message || 'The task was created, but agent delegation failed.');
            }
          } catch (delegateError) {
            delegationError = delegateError.message || 'The task was created, but agent delegation failed.';
          }
        }
      }

      onCreated?.({
        ...result.task,
        id: getId(result.task),
        status: result.task.status || task.status,
        priority: result.task.priority || task.priority,
        dueDate: result.task.dueDate || task.dueDate || null,
        projectId: result.task.projectId || task.projectId || null,
        labels: result.task.labels || task.labels,
        assigneeName: result.task.assigneeName || (task.assignToMe ? userName : ''),
        figmaNodeId: result.task.figmaNodeId || task.figma.nodeId || null,
        figmaFileKey: result.task.figmaFileKey || task.figma.fileKey || null,
        figmaNodeName: result.task.figmaNodeName || task.figma.nodeName || null,
        specIds: result.task.specIds || task.specIds,
        ...(delegationResult?.success ? {
          status: 'in_progress',
          agentSessionId: delegationResult.execution?._id,
          branch: delegationResult.agentBranch,
          agentExecution: { status: 'running' },
        } : {}),
        delegationError,
      });
    } catch (submitError) {
      setError(submitError.message || 'The task could not be created. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const projectOptions = [
    { value: '', label: projectsLoading ? 'Loading projects…' : 'Select project…' },
    ...projects.map((project) => ({
      value: getId(project),
      label: project.name || 'Untitled project',
      icon: FolderGit2,
    })),
  ];

  const specOptions = projectSpecs.map((spec) => ({
    value: getId(spec),
    label: spec.title || 'Untitled specification',
  }));

  const specPlaceholder = !task.projectId
    ? 'Select a project first'
    : projectSpecs.length === 0
      ? 'No specifications for project'
      : 'Select specifications…';

  return (
    <div className="min-h-screen bg-[#0b0f17] text-[#e2e8f0] flex flex-col">
      {/* Uniform Sticky Header */}
      <header className="workspace-header">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="workspace-title">Add new task</h1>
            {selectedProject && (
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0f1521] px-2 py-0.5 font-mono text-[11px] text-[#cbd5e1]">
                  <FolderGit2 className="h-3 w-3 text-[#12dce5]" />
                  {selectedProject.name}
                </span>
                {selectedProject.defaultBranch && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#0f1521] px-2 py-0.5 font-mono text-[11px] text-[#7c8ca1]">
                    <GitBranch className="h-3 w-3 text-[#12dce5]" />
                    {selectedProject.defaultBranch}
                  </span>
                )}
              </div>
            )}
          </div>
          <p className="workspace-subtitle mt-0.5">
            Capture the work, connect specs or Figma frames, and route it to your team or AI agent.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="btn-workspace btn-secondary shrink-0"
          >
            Cancel
          </button>
        )}
      </header>

      <div className="mx-auto w-full max-w-[1160px] flex-1 px-5 sm:px-6 py-5">
        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
          {/* Primary Form Column */}
          <section className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-5 sm:p-6 min-w-0">
            <div className="pb-4 mb-5 border-b border-white/[0.07]">
              <h2 className="text-[15px] font-semibold tracking-tight text-[#f8fafc]">Task brief</h2>
              <p className="mt-0.5 text-[12px] text-[#7c8ca1]">Define the outcome clearly so assignees or agents have complete context.</p>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="create-task-title" className="mb-1.5 block text-[12px] font-medium text-[#e2e8f0]">
                  Task title <span className="text-[#12dce5]">*</span>
                </label>
                <input
                  id="create-task-title"
                  type="text"
                  maxLength={120}
                  value={task.title}
                  onChange={(event) => updateTask('title', event.target.value)}
                  placeholder="e.g. Harden OAuth refresh token rotation"
                  required
                  className="w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 py-2 text-[13px] text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none"
                />
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#64748b]">
                  <span>Keep it actionable and scoped.</span>
                  <span className="font-mono tabular-nums">{task.title.length} / 120</span>
                </div>
              </div>

              <div>
                <label htmlFor="create-task-description" className="mb-1.5 block text-[12px] font-medium text-[#e2e8f0]">
                  Description
                </label>
                <textarea
                  id="create-task-description"
                  rows={4}
                  value={task.description}
                  onChange={(event) => updateTask('description', event.target.value)}
                  placeholder="Add implementation notes, edge cases, or acceptance criteria..."
                  className="w-full rounded-md border border-white/[0.1] bg-[#080c13] px-3 py-2.5 text-[13px] leading-relaxed text-[#f8fafc] placeholder-[#64748b] focus:border-[#12dce5]/60 focus:outline-none resize-y"
                />
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#64748b]">
                  <span>Include technical constraints or verification criteria.</span>
                  <span className="font-mono tabular-nums">{task.description.length} chars</span>
                </div>
              </div>
            </div>

            {/* Planning Details */}
            <div className="mt-6 pt-5 border-t border-white/[0.07]">
              <div className="mb-4">
                <h3 className="text-[14px] font-semibold text-[#f8fafc]">Planning details</h3>
                <p className="mt-0.5 text-[12px] text-[#7c8ca1]">Set ownership, priority, target project, and delivery metadata.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">
                    Status <span className="text-[#12dce5]">*</span>
                  </label>
                  <CustomSelect
                    ariaLabel="Status"
                    value={task.status}
                    onChange={(val) => updateTask('status', val)}
                    options={STATUS_OPTIONS}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">
                    Priority <span className="text-[#12dce5]">*</span>
                  </label>
                  <CustomSelect
                    ariaLabel="Priority"
                    value={task.priority}
                    onChange={(val) => updateTask('priority', val)}
                    options={PRIORITY_OPTIONS}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">
                    Assignee <span className="text-[#12dce5]">*</span>
                  </label>
                  <CustomSelect
                    ariaLabel="Assignee"
                    value={task.assignToMe ? 'me' : ''}
                    onChange={(val) => updateTask('assignToMe', val === 'me')}
                    options={[{ value: 'me', label: userName, icon: UserRound }]}
                    icon={UserRound}
                  />
                </div>

                <div>
                  <label htmlFor="create-task-due" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">
                    Due date
                  </label>
                  <div className="flex h-[34px] items-center gap-2 rounded-md border border-white/[0.1] bg-[#080c13] px-2.5 focus-within:border-[#12dce5]/60">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
                    <input
                      id="create-task-due"
                      type="date"
                      value={task.dueDate}
                      onChange={(event) => updateTask('dueDate', event.target.value)}
                      className="w-full min-w-0 border-0 bg-transparent text-[12.5px] text-[#f1f5f9] focus:outline-none [color-scheme:dark]"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">
                    Project <span className="text-[#12dce5]">*</span>
                  </label>
                  <CustomSelect
                    ariaLabel="Project"
                    value={task.projectId}
                    onChange={(val) => setTask((current) => ({ ...current, projectId: val, specIds: [] }))}
                    options={projectOptions}
                    icon={FolderGit2}
                    disabled={projectsLoading}
                    placeholder={projectsLoading ? 'Loading projects…' : 'Select project'}
                  />
                  {projectsError && (
                    <p className="mt-1 text-[11px] text-[#ff9fa6]">{projectsError}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="create-task-label-input" className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">
                    Labels
                  </label>
                  <div className="flex min-h-[34px] flex-wrap items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#080c13] px-2 py-1 focus-within:border-[#12dce5]/60">
                    {task.labels.map((label, index) => (
                      <span
                        key={`${label}-${index}`}
                        className={`inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${LABEL_TONES[index % LABEL_TONES.length]}`}
                      >
                        <span className="truncate">{label}</span>
                        <button
                          type="button"
                          onClick={() => updateTask('labels', task.labels.filter((item) => item !== label))}
                          aria-label={`Remove ${label} label`}
                          className="opacity-75 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    <input
                      id="create-task-label-input"
                      type="text"
                      value={task.labelInput}
                      onChange={(event) => updateTask('labelInput', event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ',') addLabel(event);
                      }}
                      onBlur={addLabel}
                      placeholder={task.labels.length ? '' : 'Add label…'}
                      aria-label="Add label"
                      className="min-w-[5rem] flex-1 border-0 bg-transparent px-1 py-0.5 text-[12px] text-[#f1f5f9] placeholder-[#64748b] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Connect Context */}
            <div className="mt-6 pt-5 border-t border-white/[0.07]">
              <div className="mb-4">
                <h3 className="text-[14px] font-semibold text-[#f8fafc]">Connect context</h3>
                <p className="mt-0.5 text-[12px] text-[#7c8ca1]">Attach specs or design frames so assignees or AI agents stay grounded in truth.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-3 rounded-lg border border-white/[0.08] bg-[#080c13] p-4 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#0f1521] text-[#12dce5]">
                      <FileCode2 className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <strong className="block text-[13px] font-semibold text-[#f8fafc]">Specification</strong>
                      <small className="block text-[11px] text-[#7c8ca1]">Architecture and acceptance rules</small>
                    </div>
                  </div>
                  <CustomMultiSelect
                    ariaLabel="Specifications"
                    values={task.specIds}
                    onChange={(next) => updateTask('specIds', next)}
                    options={specOptions}
                    placeholder={specPlaceholder}
                    disabled={submitting || !task.projectId || projectSpecs.length === 0}
                  />
                  {!task.projectId ? (
                    <p className="text-[11px] text-[#64748b]">Choose a project above to load its specifications.</p>
                  ) : projectSpecs.length === 0 ? (
                    <p className="text-[11px] text-[#64748b]">No specifications linked to this project yet.</p>
                  ) : null}
                </div>

                <div className="flex flex-col gap-3 rounded-lg border border-white/[0.08] bg-[#080c13] p-4 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#0f1521] text-[#12dce5]">
                      <BrandIcon platform="figma" className="h-4 w-4 text-[#12dce5]" />
                    </span>
                    <div className="min-w-0">
                      <strong className="block text-[13px] font-semibold text-[#f8fafc]">Figma design</strong>
                      <small className="block text-[11px] text-[#7c8ca1]">Target UI frame for exact code output</small>
                    </div>
                  </div>
                  <FigmaFramePicker
                    value={task.figma}
                    onChange={(figma) => updateTask('figma', figma)}
                    disabled={submitting}
                  />
                </div>
              </div>
            </div>

            {/* Advanced Options */}
            <div className="mt-5 pt-4 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#94a3b8] transition hover:text-[#f8fafc]"
                aria-expanded={showAdvanced}
              >
                <span>Advanced options</span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-150 ${showAdvanced ? 'rotate-180 text-[#12dce5]' : ''}`} />
              </button>

              {showAdvanced && (
                <div className="mt-3 max-w-[240px]">
                  <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Task type</label>
                  <CustomSelect
                    ariaLabel="Task type"
                    value={task.taskType}
                    onChange={(val) => updateTask('taskType', val)}
                    options={TASK_TYPE_OPTIONS}
                  />
                </div>
              )}
            </div>

            {error && (
              <div role="alert" className="mt-4 rounded-md border border-[#ff8189]/30 bg-[#ff8189]/[0.07] px-3.5 py-2.5 text-[12.5px] text-[#ff9fa6]">
                {error}
              </div>
            )}

            <footer className="mt-6 pt-4 border-t border-white/[0.07] flex items-center justify-end gap-2.5">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="btn-workspace btn-secondary"
                >
                  Cancel
                </button>
              )}
              <button
                ref={focusTargetRef}
                type="submit"
                disabled={submitting || !task.title.trim() || !task.projectId || !task.assignToMe}
                className="btn-workspace btn-primary"
              >
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                {submitting ? 'Creating task…' : 'Create task'}
              </button>
            </footer>
          </section>

          {/* Right Context & Readiness Rail */}
          <aside className="space-y-4 min-w-0">
            <section className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-4">
              <div className="flex items-start gap-2.5 mb-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#080c13] text-[#12dce5]">
                  <Bot className="h-3.5 w-3.5" />
                </span>
                <div>
                  <h2 className="text-[13px] font-semibold text-[#f8fafc]">AI Agent execution</h2>
                  <p className="text-[11.5px] text-[#7c8ca1]">Start autonomous work immediately after saving.</p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-md border border-white/[0.08] bg-[#080c13] p-3">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#f1f5f9]">Delegate to an agent</div>
                  <div className="text-[11px] text-[#64748b]">Receives brief, specs, and Figma link</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={task.delegateToAgent}
                  aria-label="Delegate to an agent"
                  onClick={() => updateTask('delegateToAgent', !task.delegateToAgent)}
                  className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                    task.delegateToAgent ? 'justify-end bg-[#12dce5]' : 'justify-start bg-[#334155]'
                  }`}
                >
                  <span className={`h-4 w-4 rounded-full ${task.delegateToAgent ? 'bg-[#070a12]' : 'bg-[#cbd5e1]'}`} />
                </button>
              </div>
              {task.delegateToAgent && (
                <p className="mt-2.5 text-[11px] text-[#12dce5]">Agent session starts automatically on an isolated branch.</p>
              )}
            </section>

            <section className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-4">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#f8fafc]">Ready to create</h2>
                  <p className="text-[11.5px] text-[#7c8ca1]">{readinessCount} of {readinessItems.length} fields set</p>
                </div>
                <span className={`font-mono text-[12px] font-semibold tabular-nums ${
                  readinessPercent === 100 ? 'text-[#56e5a9]' : 'text-[#12dce5]'
                }`}>
                  {readinessPercent}%
                </span>
              </div>

              <div className="mb-3.5 h-[2px] w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className={`h-full transition-all duration-200 ${readinessPercent === 100 ? 'bg-[#56e5a9]' : 'bg-[#12dce5]'}`}
                  style={{ width: `${readinessPercent}%` }}
                />
              </div>

              <ul className="space-y-2">
                {readinessItems.map((item) => (
                  <li
                    key={item.label}
                    className={`flex items-center gap-2 text-[12px] ${item.done ? 'text-[#e2e8f0]' : 'text-[#64748b]'}`}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        item.done
                          ? 'border-[#56e5a9] bg-[#56e5a9] text-[#070a12]'
                          : 'border-white/[0.15] bg-[#080c13]'
                      }`}
                    >
                      {item.done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                    <span className="truncate">
                      {item.label}
                      {item.optional && <span className="text-[#64748b]"> (optional)</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-4">
              <div className="flex items-center gap-2 mb-3">
                <GitBranch className="h-3.5 w-3.5 text-[#12dce5]" />
                <h2 className="text-[13px] font-semibold text-[#f8fafc]">Development context</h2>
              </div>
              <div className="flex items-center gap-2 rounded-md border border-white/[0.08] bg-[#080c13] px-2.5 py-2 font-mono text-[11px] text-[#cbd5e1]">
                <span className={`h-2 w-2 rounded-full ${selectedProject ? 'bg-[#56e5a9]' : 'bg-[#475569]'}`} />
                <span className="truncate">
                  {selectedProject ? (selectedProject.defaultBranch || 'main') : 'Select a project to link branch'}
                </span>
              </div>
              <p className="mt-2.5 text-[11px] leading-relaxed text-[#7c8ca1]">
                {task.specIds.length} spec{task.specIds.length === 1 ? '' : 's'}
                {task.figma?.fileKey ? ' · Figma attached' : ''}
                {task.specIds.length === 0 && !task.figma?.fileKey ? ' · Attach specs or Figma above for richer execution.' : ''}
              </p>
            </section>
          </aside>
        </form>
      </div>
    </div>
  );
}
