import NotificationBell from './NotificationBell';
import { getAvatarUrl, handleAvatarError } from '../lib/utils';
import { ChevronDown, GitBranch, Search } from 'lucide-react';

export default function TaskWorkspaceTopBar({ user, selectedCompany, onWorkspaceClick }) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-white/[0.07] bg-[#080c13]/95 px-6 backdrop-blur">
      <button
        type="button"
        onClick={onWorkspaceClick}
        className="inline-flex h-8 items-center gap-2 rounded-md border border-white/[0.09] bg-[#0f1521] px-2.5 text-[12px] text-[#cbd5e1] transition hover:border-white/[0.2] hover:text-white"
        aria-label="Open workspace"
      >
        <GitBranch className="h-3.5 w-3.5 text-[#12dce5]" />
        <span className="max-w-[220px] truncate font-medium">{selectedCompany?.name || 'main'}</span>
        <ChevronDown className="h-3.5 w-3.5 text-[#64748b]" />
      </button>

      <div className="flex items-center gap-3.5">
        <label className="relative hidden w-72 md:block">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
          <input
            type="search"
            aria-label="Search tasks"
            placeholder="Search tasks, projects"
            className="h-8 w-full rounded-md border border-white/[0.09] bg-[#0f1521] pl-8 pr-3 text-[12px] text-[#e2e8f0] placeholder-[#64748b] transition focus:border-[#12dce5]/55 focus:outline-none"
          />
        </label>

        <NotificationBell look="header" />
        <img
          className="h-8 w-8 rounded-full border border-white/[0.12] object-cover"
          src={getAvatarUrl(user, user?.fullName || user?.name || 'User')}
          onError={handleAvatarError(user?.fullName || user?.name || 'User')}
          alt={user?.fullName || user?.name || 'User'}
        />
      </div>
    </header>
  );
}
