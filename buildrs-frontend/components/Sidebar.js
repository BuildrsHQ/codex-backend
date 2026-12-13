import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { usePathname } from 'next/navigation';
import { tierDisplayLabel, tierDisplayDetail, resolveTier, isTrialing } from '../lib/tier';
import { ChevronRight, Zap } from 'lucide-react';
import { getAvatarUrl, handleAvatarError } from '../lib/utils';
import { subscriptionApi } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import useAuthStore from '../store/authStore';
import WorkspaceGlobalHeader from './WorkspaceGlobalHeader';
import BuildrsMascot from './BuildrsMascot';
import { BuildrsIcon } from './BuildrsSvg';

// Core build lifecycle first; secondary workspace & admin tools live under "More"
// so new users immediately see the main loop without 16 competing tabs.
const CORE_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: 'dashboard' },
  { href: '/projects', label: 'Projects', icon: 'projects' },
  { href: '/specs', label: 'Specs', icon: 'specs' },
  { href: '/editor', label: 'Editor', icon: 'editor' },
  { href: '/ai-agents', label: 'AI Agent', icon: 'agents' },
  { href: '/deploy', label: 'Deploy', icon: 'deploy' },
];

const MORE_ITEMS = [
  { href: '/tasks', label: 'Tasks', icon: 'tasks' },
  { href: '/figma', label: 'Figma', icon: 'figma' },
  { href: '/integrations', label: 'Integrations', icon: 'integrations' },
  { href: '/billing', label: 'Billing & Plans', icon: 'billing' },
  { href: '/notifications', label: 'Notifications', icon: 'notifications' },
  { href: '/support', label: 'Support Center', icon: 'support' },
  { href: '/settings', label: 'Settings', icon: 'settings' },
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
  const setSubscription = useAuthStore((s) => s.setSubscription);
  const token = useAuthStore((s) => s.token);
  const [liveCredits, setLiveCredits] = useState(() => subscription?.usage?.credits || null);

  useEffect(() => {
    if (subscription?.usage?.credits) {
      setLiveCredits(subscription.usage.credits);
    }
  }, [subscription]);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    const loadCredits = (forceRefresh = false) => {
      subscriptionApi.getCurrent(forceRefresh ? { forceRefresh: true } : undefined)
        .then((res) => {
          if (!active || !res?.subscription) return;
          setSubscription(res.subscription);
          if (res.subscription.usage?.credits) {
            setLiveCredits(res.subscription.usage.credits);
          }
        })
        .catch(() => {});
    };
    if (!subscription?.usage?.credits) loadCredits(false);
    const unsub = subscribeRealtimeDomain(['billing', 'subscription', 'agents'], () => loadCredits(true));
    return () => {
      active = false;
      unsub();
    };
  }, [token, setSubscription]); // eslint-disable-line react-hooks/exhaustive-deps

  const creditLimit = liveCredits?.limit;
  const creditUsed = Number(liveCredits?.used || 0);
  const creditRemaining = creditLimit === null || creditLimit === undefined
    ? null
    : Math.max(0, Number((liveCredits?.remaining ?? (creditLimit - creditUsed)).toFixed(2)));
  const creditPct = creditLimit > 0 ? Math.min(100, Math.round((creditRemaining / creditLimit) * 100)) : 0;
  const creditLow = creditLimit > 0 && creditRemaining <= Math.max(1, creditLimit * 0.2);
  const creditEmpty = creditLimit === 0 || (creditLimit > 0 && creditRemaining <= 0);
  const isMoreRouteActive = MORE_ITEMS.some(
    (item) => pathname === item.href || pathname.startsWith(item.href + '/')
  );
  const [moreOpen, setMoreOpen] = useState(isMoreRouteActive);

  const renderNavItem = (item) => {
    const isActive = pathname === item.href
      || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'))
      || (item.href === '/deploy' && pathname === '/ci-cd');
    const isDisabled = item.disabled || (navLocked && item.href !== '/dashboard');
    return isDisabled ? (
      <div
        key={item.href + item.label}
        className={`sidebar-nav-item ${isDisabled ? 'disabled' : ''} ${isActive ? 'active' : ''}`}
        style={{ cursor: 'not-allowed' }}
        onClick={(e) => e.preventDefault()}
      >
        <BuildrsIcon name={item.icon} active={isActive} className="sidebar-nav-icon" />
        <span>{item.label}</span>
      </div>
    ) : (
      <Link
        key={item.href + item.label}
        href={item.href}
        className={`sidebar-nav-item ${isActive ? 'active' : ''}`}
      >
        <BuildrsIcon name={item.icon} active={isActive} className="sidebar-nav-icon" />
        <span>{item.label}</span>
      </Link>
    );
  };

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
          <div className="mb-4">
            <div className="sidebar-nav-section text-[10px] tracking-wider text-zinc-500 font-semibold px-3 mb-1.5">CORE LOOP</div>
            <div className="flex flex-col gap-0.5">
              {CORE_ITEMS.map(renderNavItem)}
            </div>
          </div>

          <div className="mb-4">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              className="w-full flex items-center justify-between sidebar-nav-section text-[10px] tracking-wider text-zinc-500 hover:text-zinc-300 font-semibold px-3 mb-1.5 cursor-pointer bg-transparent border-0"
            >
              <span>WORKSPACE &amp; MORE</span>
              <ChevronRight
                size={12}
                className={`transition-transform duration-150 ${moreOpen || isMoreRouteActive ? 'rotate-90' : ''}`}
              />
            </button>
            {(moreOpen || isMoreRouteActive) && (
              <div className="flex flex-col gap-0.5">
                {MORE_ITEMS.map(renderNavItem)}
              </div>
            )}
          </div>
        </nav>

        <div className="px-3 pb-2">
          <Link
            href="/billing"
            className="block rounded-xl border border-white/[0.08] bg-[#131926]/85 px-3 py-2.5 no-underline transition hover:border-[#12dce5]/35"
            title="View monthly AI credit usage and billing"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#b9cad5]">
                <Zap size={11} className={creditEmpty ? 'text-[#ff8189]' : creditLow ? 'text-[#e5b84a]' : 'text-[#12dce5]'} />
                AI Credits
              </span>
              <span className={`font-mono text-[10px] font-semibold ${creditEmpty ? 'text-[#ff8189]' : creditLow ? 'text-[#e5b84a]' : 'text-[#a4edf0]'}`}>
                {creditLimit === null || creditLimit === undefined
                  ? (tierSlug === 'enterprise' ? 'Unlimited' : '—')
                  : creditLimit === 0
                    ? '0 (BYOM)'
                    : `${creditRemaining}/${creditLimit}`}
              </span>
            </div>
            {creditLimit > 0 && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    creditEmpty ? 'bg-[#ff8189]' : creditLow ? 'bg-[#e5b84a]' : 'bg-[#12dce5]'
                  }`}
                  style={{ width: `${creditPct}%` }}
                />
              </div>
            )}
          </Link>
        </div>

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
