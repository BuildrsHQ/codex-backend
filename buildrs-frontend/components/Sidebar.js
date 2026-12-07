import Link from 'next/link';
import { useRouter } from 'next/router';
import { usePathname } from 'next/navigation';
import { tierDisplayLabel, tierDisplayDetail, resolveTier, isTrialing } from '../lib/tier';
import {
  LayoutDashboard,
  CheckSquare,
  Users,
  Sparkles,
  Plug2,
  Settings,
  ShieldCheck,
  Rocket,
  FolderKanban,
  Edit3,
  FileText,
  Radio,
  Brain,
  LifeBuoy,
  Figma,
  Bell,
  ChevronRight,
} from 'lucide-react';
import { getAvatarUrl, handleAvatarError } from '../lib/utils';
import WorkspaceGlobalHeader from './WorkspaceGlobalHeader';
import BuildrsMascot from './BuildrsMascot';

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
      { href: '/deploy', label: 'Deploy', icon: Rocket },
    ],
  },
  {
    label: 'MANAGE',
    items: [
      { href: '/billing', label: 'Billing & Plans', icon: Plug2 },
      { href: '/audit', label: 'Audit Report', icon: ShieldCheck, disabled: true },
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
  navLocked = false,
}) {
  const router = useRouter();
  // usePathname() can be null on the first render of a dynamic route; the
  // nav highlighting below calls string methods on it, so default it.
  const pathname = usePathname() || '';

  const tierSlug = resolveTier(subscription, user?.subscription?.tier) || 'developer';
  const tierLabel = tierDisplayLabel(subscription, user?.subscription?.tier);
  const tierDetail = tierDisplayDetail(subscription, user?.subscription?.tier);
  const isTrial = isTrialing(subscription);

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
        navLocked={navLocked}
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
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = pathname === item.href
                    || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'))
                    || (item.href === '/deploy' && pathname === '/ci-cd');
                  const isDisabled = item.disabled || (navLocked && item.href !== '/dashboard');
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

        <div className="sidebar-user relative">
          <div className="pointer-events-auto absolute -top-[34px] right-3 z-20">
            <BuildrsMascot
              variant="companion"
              peeking
              size={54}
              speechAlign="right"
              speechText="Nothing touches main without you ✓"
            />
          </div>
          <Link
            href="/settings"
            className="sidebar-user-card"
            title="Profile & account settings"
          >
            <div className="sidebar-avatar-wrap">
              <img
                id="sidebarAvatar"
                className="sidebar-user-avatar"
                src={getAvatarUrl(user, user?.fullName || user?.name || 'User')}
                onError={handleAvatarError(user?.fullName || user?.name || 'User')}
                alt={user?.fullName || user?.name || 'User'}
              />
              <span className="sidebar-user-status-dot" title="Online" />
            </div>

            <div className="sidebar-user-details">
              <div className="sidebar-user-name-row">
                <span id="sidebarName" className="sidebar-user-name">
                  {user?.fullName || user?.name || 'Loading...'}
                </span>
              </div>
              <div className="sidebar-user-meta-row">
                <span id="sidebarRole" className="sidebar-user-role">
                  {Array.isArray(user?.role) ? user.role.join(', ') : (user?.role || 'Member')}
                </span>
                {tierLabel && tierLabel !== '—' && (
                  <button
                    type="button"
                    id="subscriptionBadge"
                    className={`sidebar-tier-badge sidebar-tier-${isTrial ? 'trial' : tierSlug}`}
                    title={tierDetail || `Plan: ${tierLabel}`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      router.push('/billing');
                    }}
                  >
                    <span>{tierLabel}</span>
                  </button>
                )}
              </div>
            </div>

            <ChevronRight className="sidebar-user-chevron" />
          </Link>
        </div>
      </aside>
    </>
  );
}
