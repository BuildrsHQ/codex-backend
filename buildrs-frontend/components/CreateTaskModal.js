import { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { projectApi } from '../lib/api';
import { SpecContractGlyph } from './DashboardIcons';

export default function CreateTaskModal({ onClose, onCreated }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('medium');
  const [taskType, setTaskType] = useState('local');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    setSubmitting(true);
    setError(null);
    try {
      const result = await projectApi.createTask({
        title: trimmedTitle,
        description: description.trim(),
        priority,
        taskType,
      });
      if (result.success !== false) {
        onCreated?.(result.task);
        onClose();
      } else {
        setError(result.message || 'Failed to create task');
      }
    } catch (err) {
      setError(err.message || 'Failed to create task. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-[#05080d]/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-task-modal-title"
        className="w-full max-w-md rounded-xl border border-white/[0.1] bg-[#101d2c] p-6 text-white shadow-[0_28px_90px_rgba(0,0,0,0.55)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#12dce5]/25 bg-[#12dce5]/10">
              <SpecContractGlyph className="h-4 w-4" />
            </div>
            <div>
              <h3 id="create-task-modal-title" className="text-[16px] font-semibold tracking-tight text-white">Create New Task</h3>
              <p className="text-[11px] text-[#9aaeba]">Add a task to your workspace backlog.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#909cad] transition hover:border-white/[0.1] hover:bg-white/[0.05] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-[#ec1414]/30 bg-[#ec1414]/10 px-3.5 py-2.5 text-[12px] text-[#ec8f8f]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="mb-4">
            <label className="mb-1.5 block text-[12px] font-medium text-[#c7d2dd]">Task Title <span className="text-[#12dce5]">*</span></label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Implement feature XYZ"
              className="w-full rounded-lg border border-white/[0.1] bg-[#0a0d15] px-3 py-2 text-[13px] text-white placeholder-[#748194] focus:border-[#12dce5]/50 focus:outline-none"
            />
          </div>
          <div className="mb-4">
            <label className="mb-1.5 block text-[12px] font-medium text-[#c7d2dd]">Description</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Task details"
              className="w-full resize-y rounded-lg border border-white/[0.1] bg-[#0a0d15] px-3 py-2 text-[13px] text-white placeholder-[#748194] focus:border-[#12dce5]/50 focus:outline-none"
            />
          </div>
          <div className="mb-5 grid grid-cols-2 gap-3.5">
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-[#c7d2dd]">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0a0d15] px-3 py-2 text-[13px] text-white focus:border-[#12dce5]/50 focus:outline-none"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-[#c7d2dd]">Task Type</label>
              <select
                value={taskType}
                onChange={(e) => setTaskType(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0a0d15] px-3 py-2 text-[13px] text-white focus:border-[#12dce5]/50 focus:outline-none"
              >
                <option value="local">Local BuildrsHQ</option>
                <option value="github">GitHub Issue</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-3 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="ov-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="ov-btn-primary disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {submitting ? 'Creating...' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
