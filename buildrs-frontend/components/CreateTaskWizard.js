import { useMemo, useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  GitBranch,
  Loader2,
  UserRound,
  X,
} from 'lucide-react';
import { agentApi, projectApi } from '../lib/api';
import FigmaFramePicker, { EMPTY_FIGMA_LINK } from './figma/FigmaFramePicker';
import BrandIcon from './BrandIcon';
import {
  AgentCoreGlyph,
  BlueprintRepoGlyph,
  ReadinessGaugeSvg,
  SpecContractGlyph,
} from './DashboardIcons';

const STATUS_OPTIONS = [
  { value: 'backlog', label: 'To do', dot: '#9aaeba' },
  { value: 'in_progress', label: 'In progress', dot: '#12dce5' },
  { value: 'in_review', label: 'Review', dot: '#e5b84a' },
  { value: 'blocked', label: 'Blocked', dot: '#f87171' },
  { value: 'done', label: 'Done', dot: '#34d399' },
];

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low', dot: '#34d399' },
  { value: 'medium', label: 'Medium', dot: '#e5b84a' },
  { value: 'high', label: 'High', dot: '#fb923c' },
  { value: 'critical', label: 'Critical', dot: '#f87171' },
  { value: 'urgent', label: 'Urgent', dot: '#ef4444' },
];

const TASK_TYPE_OPTIONS = [
  { value: 'local', label: 'Local BuildrsHQ' },
  { value: 'github', label: 'GitHub issue' },
  { value: 'gitlab', label: 'GitLab issue' },
];

function TaskDropdown({
  value,
  onChange,
  options = [],
  placeholder = 'Select...',
  icon: Icon = null,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const selectedOption = options.find((opt) => String(opt.value) === String(value));

  return (
    <div className="tsk-custom-dropdown" ref={containerRef}>
      <button
        type="button"
        className={`tsk-custom-dropdown-btn ${open ? 'is-open' : ''} ${disabled ? 'is-disabled' : ''}`}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="tsk-custom-dropdown-value">
          {Icon && <Icon className="w-3.5 h-3.5 shrink-0 text-[#9aaeba]" />}
          {selectedOption?.dot && (
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: selectedOption.dot }}
            />
          )}
          {selectedOption?.icon && (
            <selectedOption.icon className="w-3.5 h-3.5 shrink-0 text-[#9aaeba]" />
          )}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[#9aaeba] transition-transform duration-200 ${
            open ? 'rotate-180 text-[#12dce5]' : ''
          }`}
        />
      </button>

      {open && (
        <div className="tsk-custom-dropdown-menu" role="listbox">
          {options.map((opt) => {
            const isSelected = String(opt.value) === String(value);
            const OptIcon = opt.icon;
            return (
              <div
                key={String(opt.value)}
                role="option"
                aria-selected={isSelected}
                className={`tsk-custom-dropdown-item ${isSelected ? 'is-selected' : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span className="tsk-custom-dropdown-item-label">
                  {opt.dot && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: opt.dot }}
                    />
                  )}
                  {OptIcon && <OptIcon className="w-3.5 h-3.5 shrink-0 text-[#9aaeba]" />}
                  <span className="truncate">{opt.label}</span>
                </span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-[#12dce5]" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function getId(value) {
  return String(value?._id || value?.id || value || '');
}

export default function CreateTaskWizard({
  onClose,
  onCreated,
  companyId,
  user,
  projects = [],
  projectsLoading = false,
  specs = [],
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
    event.preventDefault();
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

  return (
    <div className="tsk-create-screen">
      <header className="tsk-create-heading">
        <div className="tsk-create-breadcrumb"><span>WORK</span><b>/</b><span>TASKS</span><b>/</b><span>NEW</span></div>
        <div className="tsk-create-title-row">
          <button type="button" className="tsk-create-back" onClick={onClose} disabled={submitting} aria-label="Back to tasks">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1>Add new task</h1>
            <p>Capture the work, connect the right context, and route it to your team.</p>
          </div>
          {selectedProject && <div className="tsk-create-project-chips">
            <span><BlueprintRepoGlyph className="w-3.5 h-3.5" />{selectedProject.name}</span>
            {selectedProject.defaultBranch && <span><GitBranch className="w-3 h-3" />{selectedProject.defaultBranch}</span>}
          </div>}
        </div>
      </header>

      <form className="tsk-create-layout" onSubmit={handleSubmit}>
        <div className="tsk-create-main">
          <section className="tsk-create-panel">
            <header className="tsk-create-panel-heading">
              <div><h2>Task brief</h2><p>Give the team enough context to get moving.</p></div>
            </header>

            <label className="tsk-create-field">
              <span>Task title <b>*</b></span>
              <input
                type="text"
                maxLength={120}
                value={task.title}
                onChange={(event) => updateTask('title', event.target.value)}
                placeholder="e.g. Harden OAuth refresh token rotation"
                required
              />
              <small><span>Keep it actionable and specific.</span><span>{task.title.length} / 120</span></small>
            </label>

            <label className="tsk-create-field tsk-create-description">
              <span>Description</span>
              <textarea
                rows={4}
                value={task.description}
                onChange={(event) => updateTask('description', event.target.value)}
                placeholder="Add implementation notes, acceptance criteria, or useful context..."
              />
              <small><span>Include implementation notes or acceptance criteria.</span><span>{task.description.length} characters</span></small>
            </label>

            <div className="tsk-create-section-title">
              <h3>Planning details</h3>
              <p>Set ownership, timing, and delivery signals.</p>
            </div>

            <div className="tsk-create-fields-grid">
              <div className="tsk-create-field">
                <span>Status <b>*</b></span>
                <TaskDropdown
                  value={task.status}
                  onChange={(val) => updateTask('status', val)}
                  options={STATUS_OPTIONS}
                />
              </div>

              <div className="tsk-create-field">
                <span>Priority <b>*</b></span>
                <TaskDropdown
                  value={task.priority}
                  onChange={(val) => updateTask('priority', val)}
                  options={PRIORITY_OPTIONS}
                />
              </div>

              <div className="tsk-create-field">
                <span>Assignee <b>*</b></span>
                <TaskDropdown
                  value={task.assignToMe ? 'me' : ''}
                  onChange={(val) => updateTask('assignToMe', val === 'me')}
                  options={[
                    { value: 'me', label: userName, icon: UserRound },
                  ]}
                  icon={UserRound}
                />
              </div>

              <label className="tsk-create-field">
                <span>Due date</span>
                <div className="tsk-custom-date-wrap">
                  <CalendarDays className="w-3.5 h-3.5 shrink-0 text-[#9aaeba]" />
                  <input
                    type="date"
                    value={task.dueDate}
                    onChange={(event) => updateTask('dueDate', event.target.value)}
                    className="tsk-custom-date-input"
                  />
                </div>
              </label>

              <div className="tsk-create-field">
                <span>Project <b>*</b></span>
                <TaskDropdown
                  value={task.projectId}
                  onChange={(val) => setTask((current) => ({ ...current, projectId: val, specIds: [] }))}
                  options={[
                    { value: '', label: projectsLoading ? 'Loading projects...' : 'No project' },
                    ...projects.map((project) => ({
                      value: getId(project),
                      label: project.name || 'Untitled project',
                      icon: BlueprintRepoGlyph,
                    })),
                  ]}
                  icon={BlueprintRepoGlyph}
                  disabled={projectsLoading}
                  placeholder={projectsLoading ? 'Loading projects...' : 'Select project'}
                />
                {projectsError && <small className="tsk-create-error-note">{projectsError}</small>}
              </div>

              <div className="tsk-create-field">
                <span>Labels</span>
                <div className="tsk-label-input">
                  {task.labels.map((label, index) => <span className={`tsk-label-chip label-${index % 3}`} key={`${label}-${index}`}>{label}<button type="button" onClick={() => updateTask('labels', task.labels.filter((item) => item !== label))} aria-label={`Remove ${label} label`}><X className="w-3 h-3" /></button></span>)}
                  <input value={task.labelInput} onChange={(event) => updateTask('labelInput', event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ',') addLabel(event); }} onBlur={addLabel} placeholder="Add label..." aria-label="Add label" />
                </div>
              </div>
            </div>

            <div className="tsk-create-section-title tsk-create-context-heading">
              <h3>Connect context</h3>
              <p>Attach the source so an assignee or agent has useful context.</p>
            </div>
            <div className="tsk-create-context-grid">
              <div className="tsk-create-context-card">
                <div className="tsk-create-context-title">
                  <span className="is-purple"><SpecContractGlyph className="w-4 h-4" /></span>
                  <div><strong>Specification</strong><small>Architecture and acceptance rules</small></div>
                </div>
                <details className="tsk-spec-picker">
                  <summary>
                    <span>{task.specIds.length ? `${task.specIds.length} specification${task.specIds.length === 1 ? '' : 's'} selected` : 'None'}</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </summary>
                  <div className="tsk-spec-options">
                    {!task.projectId ? <p>Select a project to see its specifications.</p> : projectSpecs.length === 0 ? <p>No specifications are available for this project.</p> : projectSpecs.map((spec) => {
                      const id = getId(spec);
                      return <label key={id}>
                        <input type="checkbox" checked={task.specIds.includes(id)} onChange={(event) => updateTask('specIds', event.target.checked ? [...task.specIds, id] : task.specIds.filter((specId) => specId !== id))} />
                        <span>{spec.title || 'Untitled specification'}</span>
                      </label>;
                    })}
                  </div>
                </details>
              </div>

              <div className="tsk-create-context-card">
                <span className="tsk-create-context-title">
                  <span><BrandIcon platform="figma" className="w-4 h-4 text-[#a4edf0]" /></span>
                  <span><strong>Figma design</strong><small>The AI agent codes this frame exactly</small></span>
                </span>
                <FigmaFramePicker value={task.figma} onChange={(figma) => updateTask('figma', figma)} disabled={submitting} />
              </div>
            </div>

            <details className="tsk-create-advanced">
              <summary>Advanced options <ChevronDown className="w-3.5 h-3.5" /></summary>
              <div className="tsk-create-field mt-3">
                <span>Task type</span>
                <TaskDropdown
                  value={task.taskType}
                  onChange={(val) => updateTask('taskType', val)}
                  options={TASK_TYPE_OPTIONS}
                />
              </div>
            </details>

            {error && <p role="alert" className="tsk-create-error">{error}</p>}

            <footer className="tsk-create-actions">
              <button type="button" className="tsk-create-cancel" onClick={onClose} disabled={submitting}>Cancel</button>
              <button ref={focusTargetRef} type="submit" className="tsk-create-submit" disabled={submitting || !task.title.trim() || !task.projectId || !task.assignToMe}>
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {submitting ? 'Creating task...' : 'Create task'}
              </button>
            </footer>
          </section>
        </div>

        <aside className="tsk-create-aside">
          <section className="tsk-create-panel tsk-agent-toggle-panel">
            <header className="tsk-create-panel-heading"><div><h2><AgentCoreGlyph className="w-4 h-4" /> AI Agent execution</h2><p>Start work immediately after creation.</p></div></header>
            <label className="tsk-agent-toggle">
              <span><strong>Delegate to an agent</strong><small>This agent receives this task along with all context.</small></span>
              <input type="checkbox" checked={task.delegateToAgent} onChange={(event) => updateTask('delegateToAgent', event.target.checked)} />
              <i aria-hidden="true" />
            </label>
            {task.delegateToAgent && (
              <p className="tsk-agent-note">Agent will run on your personal workspace.</p>
            )}
          </section>

          <section className="tsk-create-panel tsk-readiness-panel">
            <header className="tsk-create-panel-heading tsk-readiness-heading">
              <div><h2>Ready to create</h2><p>{readinessCount} of {readinessItems.length} fields set</p></div>
              <ReadinessGaugeSvg percent={readinessPercent} size={42} />
            </header>
            <div className="tsk-readiness-bar"><span style={{ width: `${readinessPercent}%` }} /></div>
            <ul>{readinessItems.map((item) => <li className={item.done ? 'is-done' : ''} key={item.label}>
              <span>{item.done && <Check className="w-3 h-3" />}</span><span>{item.label}{item.optional && <small> (optional)</small>}</span>
            </li>)}</ul>
          </section>

          <section className="tsk-create-panel tsk-linked-context-panel">
            <header className="tsk-create-panel-heading"><div><h2><GitBranch className="w-3.5 h-3.5" /> Linked development context</h2></div></header>
            <div className="tsk-branch-chip">
              <span className="tsk-branch-indicator" />
              <span>{selectedProject?.defaultBranch || 'Select a project to link its branch'}</span>
            </div>
            <p>Specs, Figma links, and agent runs will be attached after creation.</p>
          </section>
        </aside>
      </form>
    </div>
  );
}
