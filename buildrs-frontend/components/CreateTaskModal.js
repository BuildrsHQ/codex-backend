import { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { projectApi } from '../lib/api';
import CustomSelect from './CustomSelect';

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
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-task-modal-title"
        className="w-full max-w-md rounded-lg border border-white/[0.11] bg-[#0e1420] p-6 text-white shadow-[0_24px_60px_rgba(0,0,0,0.72)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between gap-3 border-b border-white/[0.07] pb-3.5">
          <div>
            <h3 id="create-task-modal-title" className="text-[15px] font-semibold tracking-tight text-[#f8fafc]">Create New Task</h3>
            <p className="text-[12px] text-[#7c8ca1]">Add a task to your workspace backlog.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#7c8ca1] transition hover:border-white/[0.1] hover:bg-white/[0.05] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-md border border-[#ec8f8f]/30 bg-[#ec8f8f]/10 px-3.5 py-2.5 text-[12px] text-[#ec8f8f]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="mb-4">
            <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Task Title <span className="text-[#12dce5]">*</span></label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Implement feature XYZ"
              className="ws-input w-full px-3 py-2 text-[13px]"
            />
          </div>
          <div className="mb-4">
            <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Description</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Task details"
              className="ws-textarea w-full resize-y px-3 py-2 text-[13px]"
            />
          </div>
          <div className="mb-5 grid grid-cols-2 gap-3.5">
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Priority</label>
              <CustomSelect
                ariaLabel="Priority"
                value={priority}
                onChange={(val) => setPriority(val)}
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                  { value: 'urgent', label: 'Urgent' },
                ]}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-[#cbd5e1]">Task Type</label>
              <CustomSelect
                ariaLabel="Task Type"
                value={taskType}
                onChange={(val) => setTaskType(val)}
                options={[
                  { value: 'local', label: 'Local BuildrsHQ' },
                  { value: 'github', label: 'GitHub Issue' },
                ]}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2.5 border-t border-white/[0.07] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="btn-workspace btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn-workspace btn-primary disabled:opacity-60"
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
