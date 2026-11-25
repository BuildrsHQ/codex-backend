import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { tierDisplayLabel, tierDisplayDetail, resolveTier } from '../lib/tier';
import { isDemoTourActive } from '../lib/api';
import {
  LayoutDashboard,
  CheckSquare,
  Users,
  Sparkles,
  Plug2,
  Settings,
  ShieldCheck,
  Rocket,
  Cpu,
  FolderKanban,
  Edit3,
  FileText,
  Radio,
  Brain,
  LifeBuoy,
  Figma,
  Bell,
  GitPullRequest,
} from 'lucide-react';
import { getAvatarUrl } from '../lib/utils';
import WorkspaceGlobalHeader from './WorkspaceGlobalHeader';

// Grouped by the order a session actually moves: pick the work, build it, ship
// it, work on it with others, then administer it.
const NAV_SECTIONS = [
  {
    label: 'WORK',
    items: [
      { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
      { href: '/projects', label: 'Projects', icon: FolderKanban },
      { href: '/tasks', label: 'Tasks', icon: CheckSquare },
    ],
  },
  {
    label: 'BUILD',
    items: [
      { href: '/editor', label: 'Editor', icon: Edit3 },
      { href: '/figma', label: 'Figma', icon: Figma },
      { href: '/ai-agents', label: 'AI Agent', icon: Sparkles },
      { href: '/specs', label: 'Specs', icon: FileText },
      { href: '/byom', label: 'Bring Your Own Model', icon: Cpu, byom: true },
    ],
  },
  {
    label: 'COLLABORATE',
    items: [
      { href: '/teams', label: 'Team', icon: Users, disabled: true },
      { href: '/debug-room', label: 'Debug Room', icon: Radio, disabled: true },
      { href: '/integrations', label: 'Integrations', icon: Brain },
    ],
  },
  {
    label: 'SHIP',
    items: [
      { href: '/source-code', label: 'Git & PRs', icon: GitPullRequest },
      { href: '/deploy', label: 'Deploy', icon: Rocket },
    ],
  },
  {
    label: 'MANAGE',
    items: [
      { href: '/billing', label: 'Billing & Plans', icon: Plug2 },
      { href: '/audit', label: 'Audit Report', icon: ShieldCheck },
      { href: '/notifications', label: 'Notifications', icon: Bell },
      { href: '/support', label: 'Support Center', icon: LifeBuoy },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export default function Sidebar({
  user,
  subscription,
  headerBranch,
  onWorkspaceClick,
  searchContent,
  onSearch,
  availableBranches,
  selectedBranch,
  onBranchSelect,
  branchError,
}) {
  // usePathname() can be null on the first render of a dynamic route; the
  // nav highlighting below calls string methods on it, so default it.
  const pathname = usePathname() || '';

  // Bring Your Own Model is a Free/Developer feature. Compute after mount so the
  // server render and first client render agree (avoids hydration drift); the
  // backend still enforces the tier on every request.
  const [byomAllowed, setByomAllowed] = useState(true);
  useEffect(() => {
    const tier = resolveTier(subscription, user?.subscription?.tier) || 'developer';
    setByomAllowed(isDemoTourActive() || tier === 'developer');
  }, [subscription, user]);

  return (
    <>
      <WorkspaceGlobalHeader
        user={user}
        branch={headerBranch}
        onWorkspaceClick={onWorkspaceClick}
        searchContent={searchContent}
        onSearch={onSearch}
        availableBranches={availableBranches}
        selectedBranch={selectedBranch}
        onBranchSelect={onBranchSelect}
        branchError={branchError}
      />
      <aside className="workspace-sidebar">
        {/* <div className="sidebar-logo">
          <Link href="/dashboard" className="sidebar-logo-content no-underline" style={{ textDecoration: 'none' }}>
            <img src="/buildrs.png" alt="BuildrsHQ" className="w-7 h-7 rounded" />
            <span className="sidebar-logo-text text-[17px] font-semibold tracking-tight text-white">
              Buildrs
            </span>
            <span className="mkt-mono text-[10px] uppercase tracking-[0.18em] text-[#748194]">· hq</span>
          </Link>
        </div> */}

        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((section) => (
            <div key={section.label} className="mb-4">
              <div className="sidebar-nav-section text-[10px] tracking-wider text-zinc-500 font-semibold px-3 mb-1.5">{section.label}</div>
              <div className="flex flex-col gap-0.5">
                {section.items.filter((item) => !item.byom || byomAllowed).map((item) => {
                  const Icon = item.icon;
                  const isActive = pathname === item.href
                    || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'))
                    || (item.href === '/deploy' && pathname === '/ci-cd');
                  const isDisabled = item.disabled;
                  const LinkComponent = Link;
                  return (
                    isDisabled ? (
                      <div
                        key={item.href + item.label}
                        className={`sidebar-nav-item ${isDisabled ? 'disabled' : ''} ${isActive ? 'active' : ''}`}
                        style={{ cursor: 'not-allowed' }}
                        onClick={(e) => e.preventDefault()}
                      >
                        <Icon className="sidebar-nav-icon" />
                        <span>{item.label}</span>
                      </div>
                    ) : (
                      <Link
                        key={item.href + item.label}
                        href={item.href}
                        className={`sidebar-nav-item ${isActive ? 'active' : ''}`}
                      >
                        <Icon className="sidebar-nav-icon" />
                        <span>{item.label}</span>
                      </Link>
                    )
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="sidebar-user border-t border-white/5 pt-3 mt-auto">
          <div className="sidebar-user-info">
            <img
              id="sidebarAvatar"
              className="sidebar-user-avatar"
              src={getAvatarUrl(user, user?.fullName || user?.name || 'User')}
              alt={user?.fullName || user?.name}
            />
            <div className="sidebar-user-details">
              <div id="sidebarName" className="sidebar-user-name">
                {user?.fullName || user?.name || 'Loading...'}
              </div>
              <div id="sidebarRole" className="sidebar-user-role text-zinc-400 text-xs">
                {Array.isArray(user?.role) ? user.role.join(', ') : (user?.role || 'Member')}
              </div>
            </div>
          </div>
          {tierDisplayLabel(subscription, user?.subscription?.tier) && (
            <div id="subscriptionBadge" className="sidebar-badge" title={tierDisplayDetail(subscription, user?.subscription?.tier)}>
              {tierDisplayLabel(subscription, user?.subscription?.tier)}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}