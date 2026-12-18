import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { Bell, Check, CheckCheck, Trash2, Volume2, VolumeX, Loader2, Lock } from 'lucide-react';
import {
  useNotificationStore,
  markAsRead,
  markAllAsRead,
  clearReadNotifications,
} from '../store/notificationStore';
import { playTestSound } from '../lib/notificationSound';
import { getAvatarUrl, handleAvatarError } from '../lib/utils';

// Map event types to a colour so the bell reads at a glance.
const TONE = {
  mention: 'var(--danger, #ec1414)',
  direct_message: 'var(--accent, #6366f1)',
  task_assigned: 'var(--warning, #e5b84a)',
  agent_failed: 'var(--danger, #ec1414)',
  agent_needs_input: 'var(--warning, #e5b84a)',
  deployment_started: 'var(--accent, #12dce5)',
  deployment_failed: 'var(--danger, #ec1414)',
  deployment_heal_failed: 'var(--danger, #ec1414)',
  deployment_healing: 'var(--warning, #e5b84a)',
  deployment_healed: 'var(--success, #03ba03)',
  payment_failed: 'var(--danger, #ec1414)',
  payment_succeeded: 'var(--success, #03ba03)',
  trial_expiring: 'var(--danger, #ec1414)',
  deployment_succeeded: 'var(--success, #03ba03)',
  spec_verified: 'var(--success, #03ba03)',
  spec_failed: 'var(--danger, #ec1414)',
};

function timeAgo(iso) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(then).toLocaleDateString();
}

function NotificationRow({ notification, onOpen }) {
  const unread = !notification.read;
  const tone = TONE[notification.type];

  const handleClick = () => {
    onOpen(notification);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`notif-row ${unread ? 'notif-row-unread' : ''}`}
      style={tone ? { borderLeft: `3px solid ${tone}` } : undefined}
      title={notification.message}
    >
      {notification.actorAvatar || notification.actorName ? (
        <img
          className="notif-avatar"
          src={getAvatarUrl(notification, notification.actorName || 'User')}
          onError={handleAvatarError(notification.actorName || 'User')}
          alt=""
        />
      ) : (
        <span className="notif-avatar notif-avatar-fallback" style={tone ? { background: tone } : undefined}>
          <Bell size={14} />
        </span>
      )}
      <span className="notif-body">
        <span className="notif-title">
          {notification.title}
          {notification.locked && (
            <Lock size={10} className="notif-lock-inline" aria-label="Can't be deleted until the trial ends" />
          )}
        </span>
        <span className="notif-message">{notification.message}</span>
        <span className="notif-time">{timeAgo(notification.createdAt)}</span>
      </span>
      {unread && <span className="notif-unread-dot" aria-label="Unread" />}
    </button>
  );
}

/**
 * @param {object} props
 * @param {'down'|'up'} [props.placement] Which way the panel grows. 'up' for the
 *   sidebar (bell pinned to the bottom edge), 'down' for a top header.
 * @param {boolean} [props.look] 'header' swaps in the compact button styling used
 *   by the dashboard header, so the two controls look identical.
 */
export default function NotificationBell({ placement = 'down', look, navigationLocked = false } = {}) {
  const router = useRouter();
  const items = useNotificationStore((s) => s.items);
  const count = useNotificationStore((s) => s.count);
  const loading = useNotificationStore((s) => s.loading);
  const muted = useNotificationStore((s) => s.muted);
  const connected = useNotificationStore((s) => s.connected);
  const toggleMuted = useNotificationStore((s) => s.toggleMuted);
  const [open, setOpen] = useState(false);
  const panelRef = useRef(null);

  // Close on outside click / Escape so the panel behaves like a real menu.
  useEffect(() => {
    if (!open) return undefined;
    const onClick = (event) => {
      if (panelRef.current && !panelRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleOpenItem = (notification) => {
    setOpen(false);
    if (!notification.read) markAsRead(notification._id);
    if (!navigationLocked && notification.link) router.push(notification.link);
  };

  const handleToggleSound = () => {
    const nextMuted = toggleMuted();
    // Un-muting deserves immediate confirmation, even on a visible tab.
    if (!nextMuted) playTestSound();
  };

  return (
    <div
      className={`notif-bell-wrap${placement === 'up' ? ' notif-bell-wrap-up' : ''}`}
      ref={panelRef}
    >
      {/* <button
        type="button"
        className={look === 'header' ? 'btn-workspace btn-secondary notif-bell-btn-header' : 'notif-bell-btn'}
        onClick={() => setOpen((v) => !v)}
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        aria-expanded={open}
        title={connected ? 'Notifications (live)' : 'Notifications (reconnecting…)'}
      >
        <Bell size={18} />
        {count > 0 && <span className="notif-badge">{count > 99 ? '99+' : count}</span>}
      </button> */}

      <button
        type="button"
        className={
          look === 'header'
            ? 'relative h-8 w-8 rounded-md bg-[#0f1521] border border-white/[0.09] flex items-center justify-center text-[#94a3b8] hover:border-white/[0.2] hover:text-white transition'
            : 'notif-bell-btn'
        }
        onClick={() => setOpen((v) => !v)}
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        aria-expanded={open}
        title={connected ? 'Notifications (live)' : 'Notifications (reconnecting…)'}
      >
        <Bell size={15} className={look === 'header' ? 'text-current' : undefined} />
        {count > 0 && (
          <span
            className={
              look === 'header'
                ? 'absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#ff5d6c] text-white font-mono text-[10px] font-semibold flex items-center justify-center tabular-nums'
                : 'notif-badge'
            }
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notifications">
          <div className="notif-panel-head">
            <span className="notif-panel-title">Notifications</span>
            <div className="notif-panel-actions">
              <button
                type="button"
                className="notif-icon-btn"
                onClick={handleToggleSound}
                title={muted ? 'Unmute notification sounds' : 'Mute notification sounds'}
                aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
              >
                {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <button
                type="button"
                className="notif-icon-btn"
                onClick={markAllAsRead}
                disabled={!count}
                title="Mark all as read"
                aria-label="Mark all as read"
              >
                <CheckCheck size={15} />
              </button>
              <button
                type="button"
                className="notif-icon-btn"
                onClick={clearReadNotifications}
                title="Clear read notifications"
                aria-label="Clear read notifications"
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>

          <div className="notif-list">
            {loading && items.length === 0 && (
              <div className="notif-empty">
                <Loader2 size={16} className="notif-spin" /> Loading…
              </div>
            )}
            {!loading && items.length === 0 && (
              <div className="notif-empty">
                <Check size={16} /> You&apos;re all caught up
              </div>
            )}
            {items.map((notification) => (
              <NotificationRow
                key={notification._id}
                notification={notification}
                onOpen={handleOpenItem}
              />
            ))}
          </div>

          <button
            type="button"
            className="notif-panel-footer"
            onClick={() => {
              setOpen(false);
              if (!navigationLocked) router.push('/notifications');
            }}
          >
            View all notifications
          </button>
        </div>
      )}
    </div>
  );
}
