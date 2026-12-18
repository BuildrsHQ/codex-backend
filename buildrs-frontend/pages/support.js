import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import {
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  FileText,
  Headphones,
  KeyRound,
  Layers,
  ListFilter,
  Loader2,
  Mail,
  MessageSquare,
  PenSquare,
  Plus,
  Send,
  ShieldCheck,
  Upload,
  User,
  Wrench,
  X,
} from 'lucide-react';

const MAX_DETAILS = 200;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.pdf'];

const TOPICS = [
  {
    id: 'billing',
    title: 'Billing & payments',
    description: 'Unexpected charges, invoices or refunds',
    complaint: 'Billing & Payment Complaint',
    icon: CreditCard,
  },
  {
    id: 'account',
    title: 'Account & access',
    description: 'Sign-in issues, permissions or locked accounts',
    complaint: 'Account & Access Complaint',
    icon: KeyRound,
  },
  {
    id: 'plans',
    title: 'Plans & subscriptions',
    description: 'Upgrades, plan limits or cancellations',
    complaint: 'Plans & Subscriptions Complaint',
    icon: Layers,
  },
  {
    id: 'technical',
    title: 'Technical issues',
    description: 'Something not working in your workspace',
    complaint: 'Technical Issue',
    icon: Wrench,
  },
];

const CATEGORY_LABELS = {
  billing: 'Customer Care · Billing',
  account: 'Customer Care · Account access',
  plans: 'Customer Care · Plans',
  technical: 'Customer Care · Technical',
  direct: 'Customer Care · Direct',
  general: 'Customer Care',
};

const DIRECT_PATH = {
  id: 'direct',
  title: 'Direct Message',
  subtitle: 'Express yourself better by sending a direct message',
};

const STATUS_STYLES = {
  open: { bg: 'rgba(229, 184, 74, 0.12)', border: 'rgba(229, 184, 74, 0.3)', text: '#e5b84a', label: 'Open' },
  'in-progress': { bg: 'rgba(18, 220, 229, 0.12)', border: 'rgba(18, 220, 229, 0.3)', text: '#12dce5', label: 'In Progress' },
  in_progress: { bg: 'rgba(18, 220, 229, 0.12)', border: 'rgba(18, 220, 229, 0.3)', text: '#12dce5', label: 'In Progress' },
  resolved: { bg: 'rgba(52, 211, 153, 0.12)', border: 'rgba(52, 211, 153, 0.3)', text: '#34d399', label: 'Resolved' },
  closed: { bg: 'rgba(154, 174, 186, 0.12)', border: 'rgba(154, 174, 186, 0.25)', text: '#9aaeba', label: 'Closed' },
};

const PRIORITY_STYLES = {
  low: { bg: 'rgba(154, 174, 186, 0.1)', text: '#9aaeba', label: 'Low' },
  medium: { bg: 'rgba(229, 184, 74, 0.12)', text: '#e5b84a', label: 'Medium' },
  high: { bg: 'rgba(251, 146, 60, 0.12)', text: '#fb923c', label: 'High' },
  urgent: { bg: 'rgba(248, 113, 113, 0.12)', text: '#f87171', label: 'Urgent' },
};

function formatTicketDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffMins < 2) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function scrollToTop() {
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function StepEyebrow({ children }) {
  return <p className="supc-eyebrow">{children}</p>;
}

function PathBadge({ children }) {
  return <span className="supc-badge">{children}</span>;
}

function SupportStart({ onTopic, onDirect }) {
  return (
    <div className="supc-stack">
      <section className="supc-hero">
        <div className="supc-hero-head">
          <StepEyebrow>Step 1 of 3 · Get started</StepEyebrow>
          <h2 className="supc-h2">How can we help?</h2>
          <p className="supc-sub">
            Both options connect you with Customer Care. Choose what works best for you.
          </p>
        </div>

        <div className="supc-paths">
          <article className="supc-path">
            <div className="supc-path-top">
              <span className="supc-path-icon" aria-hidden="true">
                <ListFilter className="h-5 w-5" />
              </span>
              <PathBadge>Guided path</PathBadge>
            </div>
            <h3 className="supc-h3">Start with a complaint topic</h3>
            <p className="supc-path-copy">
              We&apos;ll prefill a subject to help you get started. You can edit every detail before sending.
            </p>

            <div className="supc-topics">
              {TOPICS.map((topic) => {
                const Icon = topic.icon;
                return (
                  <button
                    key={topic.id}
                    type="button"
                    className="supc-topic"
                    onClick={() => onTopic(topic)}
                  >
                    <span className="supc-topic-icon" aria-hidden="true">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="supc-topic-text">
                      <span className="supc-topic-title">{topic.title}</span>
                      <span className="supc-topic-desc">{topic.description}</span>
                    </span>
                    <ChevronRight className="supc-topic-arrow" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </article>

          <article className="supc-path supc-path-direct">
            <div className="supc-path-top">
              <span className="supc-path-icon" aria-hidden="true">
                <PenSquare className="h-5 w-5" />
              </span>
              <PathBadge>Direct path</PathBadge>
            </div>
            <h3 className="supc-h3">Message Customer Care directly</h3>
            <p className="supc-path-copy">
              Prefer to explain it in your own words? Write your subject and message without choosing a topic.
            </p>

            <ul className="supc-checks">
              <li><Check className="h-4 w-4" aria-hidden="true" /> Your own subject and message</li>
              <li><Check className="h-4 w-4" aria-hidden="true" /> Screenshots and files welcome</li>
              <li><Check className="h-4 w-4" aria-hidden="true" /> Straight to our Customer Care team</li>
            </ul>

            <div className="supc-direct-action">
              <button type="button" className="supc-btn supc-btn-primary" onClick={onDirect}>
                Send Direct Message
              </button>
            </div>
          </article>
        </div>
      </section>

      <section className="supc-steps" aria-label="How support works">
        <div className="supc-step">
          <span className="supc-step-icon" aria-hidden="true"><Send className="h-4 w-4" /></span>
          <div>
            <p className="supc-step-title">Send your request</p>
            <p className="supc-step-copy">Tell us what happened and add any useful files.</p>
          </div>
        </div>
        <div className="supc-step">
          <span className="supc-step-icon" aria-hidden="true"><Headphones className="h-4 w-4" /></span>
          <div>
            <p className="supc-step-title">We take it from here</p>
            <p className="supc-step-copy">A Customer Care specialist reviews your message.</p>
          </div>
        </div>
        <div className="supc-step">
          <span className="supc-step-icon" aria-hidden="true"><Mail className="h-4 w-4" /></span>
          <div>
            <p className="supc-step-title">Watch your inbox</p>
            <p className="supc-step-copy">Expect a reply within 1 business day.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function SupportForm({
  mode,
  topic,
  subject,
  setSubject,
  details,
  setDetails,
  files,
  fileError,
  onAddFiles,
  onRemoveFile,
  onCancel,
  onChangeTopic,
  onSubmit,
  submitting,
  error,
}) {
  const inputRef = useRef(null);
  const title = mode === 'guided' && topic ? topic.complaint : DIRECT_PATH.title;
  const panelTitle = mode === 'guided' ? 'Tell us what happened' : 'Tell us what’s going on';
  const detailsLabel = mode === 'guided' ? 'Complaint details' : 'Message';
  const detailsPlaceholder = mode === 'guided' ? 'Write your complaint' : 'Write your message';

  const handleDrop = (event) => {
    event.preventDefault();
    onAddFiles(event.dataTransfer?.files);
  };

  return (
    <div className="supc-workspace">
      <form
        className="supc-form-panel"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="supc-form-head">
          <StepEyebrow>Step 2 of 3 · Guided complaint</StepEyebrow>
          <h2 className="supc-h2">{panelTitle}</h2>
          <p className="supc-sub">
            We&apos;ve started your subject for you. Review it and describe what happened.
          </p>
        </div>

        {error && <div className="std-alert std-alert-error">{error}</div>}

        <div className="supc-field">
          <div className="supc-label-row">
            <label className="supc-label" htmlFor="support-subject">Subject *</label>
            <button type="button" className="supc-link" onClick={onChangeTopic}>
              Change topic
            </button>
          </div>
          <div className={`supc-input-wrap ${mode === 'guided' ? 'has-leading' : ''}`}>
            {mode === 'guided' && (
              <CheckCircle2 className="supc-input-icon" aria-hidden="true" />
            )}
            <input
              id="support-subject"
              type="text"
              required
              maxLength={160}
              className="supc-input"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="Enter complaint subject"
            />
          </div>
        </div>

        <div className="supc-field">
          <label className="supc-label" htmlFor="support-details">{detailsLabel} *</label>
          <textarea
            id="support-details"
            required
            maxLength={MAX_DETAILS}
            rows={8}
            className="supc-textarea"
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            placeholder={detailsPlaceholder}
          />
          <p className="supc-counter">{details.length}/{MAX_DETAILS}</p>
        </div>

        <div className="supc-field">
          <p className="supc-label">Attachments <span className="supc-optional">(optional)</span></p>
          <div
            className="supc-dropzone"
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
          >
            <Upload className="supc-drop-icon" aria-hidden="true" />
            <div className="supc-drop-text">
              <span className="supc-drop-title">Choose a file or drag it here</span>
              <span className="supc-drop-sub">PNG, JPG or PDF · up to 10 MB per file</span>
            </div>
            <Plus className="supc-drop-plus" aria-hidden="true" />
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              multiple
              accept=".png,.jpg,.jpeg,.pdf"
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => {
                onAddFiles(event.target.files);
                event.target.value = '';
              }}
            />
          </div>

          {fileError && <p className="supc-file-error">{fileError}</p>}

          {files.length > 0 && (
            <ul className="supc-files">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="supc-file">
                  <span className="supc-file-icon" aria-hidden="true"><FileText className="h-4 w-4" /></span>
                  <span className="supc-file-text">
                    <span className="supc-file-name">{file.name}</span>
                    <span className="supc-file-meta">{formatBytes(file.size)} · Ready to send</span>
                  </span>
                  <button
                    type="button"
                    className="supc-file-remove"
                    onClick={() => onRemoveFile(index)}
                    aria-label={`Remove ${file.name}`}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="supc-form-actions">
          <button type="button" className="supc-btn supc-btn-outline" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="supc-btn supc-btn-primary"
            disabled={submitting || !subject.trim() || !details.trim()}
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {mode === 'guided' ? 'Submit Complaint' : 'Send Message'}
          </button>
        </div>
      </form>

      <aside className="supc-aside">
        <div className="supc-aside-card">
          <span className="supc-aside-icon" aria-hidden="true">
            <Headphones className="h-5 w-5" />
          </span>
          <h3 className="supc-h3">You&apos;re in the right place</h3>
          <p className="supc-aside-copy">
            Customer Care can help with billing, account access and anything blocking your workspace.
          </p>
          <p className="supc-aside-strong">Usually within 1 business day</p>
          <p className="supc-aside-copy">
            We&apos;ll email your account address when there&apos;s an update.
          </p>
        </div>
        <p className="supc-safety">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          <span>Please don&apos;t include passwords, API keys or full card details.</span>
        </p>
      </aside>
    </div>
  );
}

function SupportSuccess({ ticket, mode, subject, details, files, firstName, fullName, onBack }) {
  const [copied, setCopied] = useState(false);
  const reference = ticket?.referenceNumber || ticket?.ticketId || '—';
  const attachments = ticket?.attachments?.length
    ? ticket.attachments
    : files.map((file) => ({ name: file.name, size: file.size }));
  const category = ticket?.category || mode;
  const summaryLabel = mode === 'direct' ? 'Message Summary' : 'Complaint Summary';

  const copyReference = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(reference);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      // Clipboard access can be blocked; the reference stays visible.
    }
  }, [reference]);

  return (
    <section className="supc-success">
      <div className="supc-success-inner">
        <span className="supc-success-mark" aria-hidden="true">
          <Check className="h-7 w-7" />
        </span>
        <StepEyebrow>{mode === 'direct' ? 'Message sent' : 'Complaint submitted'}</StepEyebrow>
        <h2 className="supc-success-title">
          Thanks, {firstName}. We&apos;ve got your message
        </h2>

        <div className="supc-ref">
          <div>
            <p className="supc-ref-label">Your reference number</p>
            <p className="supc-ref-value">{reference}</p>
          </div>
          <button type="button" className="supc-copy" onClick={copyReference}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Copied' : 'Copy reference'}
          </button>
        </div>

        <div className="supc-summary">
          <h3 className="supc-summary-title">{summaryLabel}</h3>

          <p className="supc-summary-label">Subject</p>
          <p className="supc-summary-value">{subject}</p>

          <p className="supc-summary-label">Details</p>
          <p className="supc-summary-body">{details}</p>

          <div className="supc-summary-grid">
            <div>
              <p className="supc-summary-label">Sent to</p>
              <p className="supc-summary-value">{CATEGORY_LABELS[category] || CATEGORY_LABELS.general}</p>
            </div>
            <div>
              <p className="supc-summary-label">Sent by</p>
              <p className="supc-summary-value">{fullName}</p>
            </div>
          </div>

          {attachments.length > 0 && (
            <div className="supc-summary-attachment">
              {attachments.map((file, index) => (
                <div key={`${file.name}-${index}`} className="supc-summary-file">
                  <span className="supc-file-icon" aria-hidden="true"><FileText className="h-4 w-4" /></span>
                  <span className="supc-file-text">
                    <span className="supc-file-name">{file.name}</span>
                    <span className="supc-file-meta">
                      {formatBytes(file.size)}
                      {index === attachments.length - 1
                        ? ` · ${attachments.length} attachment${attachments.length === 1 ? '' : 's'} sent`
                        : ''}
                    </span>
                  </span>
                  <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                </div>
              ))}
            </div>
          )}
        </div>

        <button type="button" className="supc-btn supc-btn-primary supc-success-back" onClick={onBack}>
          View My Requests
        </button>
      </div>
    </section>
  );
}

function SupportTicketList({ tickets = [], loading = false, onSelectTicket, onNewTicket }) {
  const [filter, setFilter] = useState('all');

  const filteredTickets = useMemo(() => {
    if (filter === 'all') return tickets;
    return tickets.filter((t) => {
      const status = String(t.status || '').toLowerCase().replace('_', '-');
      return status === filter;
    });
  }, [tickets, filter]);

  const stats = useMemo(() => {
    const total = tickets.length;
    const active = tickets.filter((t) => ['open', 'in-progress', 'in_progress'].includes(t.status)).length;
    const resolved = tickets.filter((t) => ['resolved', 'closed'].includes(t.status)).length;
    return { total, active, resolved };
  }, [tickets]);

  return (
    <div className="supc-tickets-view">
      <div className="supc-top-bar">
        <div>
          <StepEyebrow>Customer Care / Support History</StepEyebrow>
          <h2 className="supc-h2">Your Support Requests</h2>
          <p className="supc-sub">
            Track complaints, follow up on questions, and communicate with Customer Care specialists.
          </p>
        </div>
        <button type="button" className="supc-btn supc-btn-primary" onClick={onNewTicket}>
          <Plus className="h-4 w-4" /> New Request
        </button>
      </div>

      <div className="supc-stats-grid">
        <div className="supc-stat-card">
          <span className="supc-stat-label">Total Requests</span>
          <span className="supc-stat-val">{stats.total}</span>
        </div>
        <div className="supc-stat-card">
          <span className="supc-stat-label">In Progress / Open</span>
          <span className="supc-stat-val text-amber-400">{stats.active}</span>
        </div>
        <div className="supc-stat-card">
          <span className="supc-stat-label">Resolved</span>
          <span className="supc-stat-val text-emerald-400">{stats.resolved}</span>
        </div>
      </div>

      <div className="supc-filter-row">
        {[
          { key: 'all', label: `All (${tickets.length})` },
          { key: 'open', label: 'Open' },
          { key: 'in-progress', label: 'In Progress' },
          { key: 'resolved', label: 'Resolved' },
          { key: 'closed', label: 'Closed' },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`supc-filter-btn ${filter === tab.key ? 'is-active' : ''}`}
            onClick={() => setFilter(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-[#9aaeba] gap-2">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading your requests...
        </div>
      ) : filteredTickets.length === 0 ? (
        <div className="supc-hero text-center py-12">
          <p className="text-[#9aaeba] text-[13px] mb-4">No tickets found under this filter.</p>
          <button type="button" className="supc-btn supc-btn-outline inline-flex" onClick={() => setFilter('all')}>
            View all requests
          </button>
        </div>
      ) : (
        <div className="supc-tickets-list">
          {filteredTickets.map((ticket) => {
            const rawStatus = String(ticket.status || 'open').toLowerCase().replace('_', '-');
            const statusMeta = STATUS_STYLES[rawStatus] || STATUS_STYLES.open;
            const priorityMeta = PRIORITY_STYLES[String(ticket.priority || 'medium').toLowerCase()] || PRIORITY_STYLES.medium;
            const refText = ticket.referenceNumber ? `#${ticket.referenceNumber}` : `#${String(ticket.ticketId || '').slice(-8)}`;
            const messageCount = (ticket.messages || []).length;
            const lastUpdated = formatTicketDate(ticket.updatedAt || ticket.createdAt);
            const snippet = ticket.messages?.[0]?.message || ticket.subject || 'Support complaint';

            return (
              <article
                key={ticket._id || ticket.ticketId}
                className="supc-ticket-card"
                onClick={() => onSelectTicket(ticket.ticketId)}
              >
                <div className="supc-ticket-card-top">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="supc-ticket-ref">{refText}</span>
                    <span className="supc-ticket-category">
                      {CATEGORY_LABELS[ticket.category] || CATEGORY_LABELS.general}
                    </span>
                  </div>
                  <div className="supc-ticket-badges">
                    <span
                      className="supc-status-badge"
                      style={{ background: statusMeta.bg, color: statusMeta.text, border: `1px solid ${statusMeta.border}` }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: statusMeta.text }} />
                      {statusMeta.label}
                    </span>
                    <span
                      className="supc-status-badge"
                      style={{ background: priorityMeta.bg, color: priorityMeta.text }}
                    >
                      {priorityMeta.label}
                    </span>
                  </div>
                </div>

                <div>
                  <h3 className="supc-ticket-subject">{ticket.subject}</h3>
                  <p className="supc-ticket-preview">{snippet}</p>
                </div>

                <div className="supc-ticket-card-foot">
                  <div className="supc-ticket-meta-items">
                    <span className="supc-ticket-meta-item">
                      <Clock className="h-3.5 w-3.5 text-[#748194]" /> Updated {lastUpdated}
                    </span>
                    {messageCount > 0 && (
                      <span className="supc-ticket-meta-item">
                        <MessageSquare className="h-3.5 w-3.5 text-[#748194]" /> {messageCount} message{messageCount === 1 ? '' : 's'}
                      </span>
                    )}
                    {(ticket.attachments || []).length > 0 && (
                      <span className="supc-ticket-meta-item">
                        <FileText className="h-3.5 w-3.5 text-[#748194]" /> {ticket.attachments.length} attachment{ticket.attachments.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                  <span className="supc-ticket-view-link">
                    View discussion <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SupportTicketDetail({ ticketId, onBack, user }) {
  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyError, setReplyError] = useState('');
  const messagesEndRef = useRef(null);

  const fetchTicket = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await apiFetch(`/api/support/tickets/${encodeURIComponent(ticketId)}`, { forceRefresh: true });
      if (res?.ticketId || res?._id) {
        setTicket(res);
      } else {
        throw new Error(res?.message || 'Ticket not found');
      }
    } catch (err) {
      if (!silent) setError(err.message || 'Could not load ticket details');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    fetchTicket();
  }, [fetchTicket]);

  const sendReply = async (e) => {
    e?.preventDefault();
    if (!replyText.trim() || sending) return;
    setSending(true);
    setReplyError('');
    try {
      const res = await apiFetch(`/api/support/tickets/${encodeURIComponent(ticketId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: replyText.trim() }),
      });
      if (res?.success === false) {
        throw new Error(res.message || 'Failed to send reply');
      }
      setReplyText('');
      await fetchTicket(true);
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      setReplyError(err.message || 'Failed to send reply');
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-[#9aaeba] gap-2">
        <Loader2 className="h-6 w-6 animate-spin" /> Loading ticket details...
      </div>
    );
  }

  if (error || !ticket) {
    return (
      <div className="supc-hero text-center py-12">
        <p className="text-[#f87171] mb-4">{error || 'Ticket not found'}</p>
        <button type="button" className="supc-btn supc-btn-primary inline-flex" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" /> Back to Requests
        </button>
      </div>
    );
  }

  const rawStatus = String(ticket.status || 'open').toLowerCase().replace('_', '-');
  const statusMeta = STATUS_STYLES[rawStatus] || STATUS_STYLES.open;
  const priorityMeta = PRIORITY_STYLES[String(ticket.priority || 'medium').toLowerCase()] || PRIORITY_STYLES.medium;
  const refText = ticket.referenceNumber ? `#${ticket.referenceNumber}` : `#${String(ticket.ticketId || '').slice(-8)}`;
  const isClosed = ['resolved', 'closed'].includes(rawStatus);

  return (
    <div className="supc-thread-container">
      <div className="supc-thread-header-bar">
        <div className="supc-thread-header-left">
          <button type="button" className="supc-back" onClick={onBack} aria-label="Back to tickets">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="supc-thread-ref-badge">{refText}</span>
              <span className="supc-ticket-category">{CATEGORY_LABELS[ticket.category] || CATEGORY_LABELS.general}</span>
            </div>
            <h2 className="supc-thread-title">{ticket.subject}</h2>
          </div>
        </div>
        <div className="supc-ticket-badges">
          <span
            className="supc-status-badge"
            style={{ background: statusMeta.bg, color: statusMeta.text, border: `1px solid ${statusMeta.border}` }}
          >
            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: statusMeta.text }} />
            {statusMeta.label}
          </span>
          <span
            className="supc-status-badge"
            style={{ background: priorityMeta.bg, color: priorityMeta.text }}
          >
            {priorityMeta.label}
          </span>
        </div>
      </div>

      <div className="supc-thread-layout">
        <div className="supc-thread-main">
          <div className="supc-thread-box">
            <div className="supc-messages-list">
              {(ticket.messages || []).map((msg, index) => {
                const isUser = msg.sender === 'user';
                return (
                  <div
                    key={index}
                    className={`supc-msg-item ${isUser ? 'supc-msg-user' : 'supc-msg-agent'}`}
                  >
                    <div className="supc-msg-meta">
                      {isUser ? (
                        <>
                          <span>{msg.senderName || user?.fullName || 'You'}</span>
                          <span>·</span>
                          <span>{formatTicketDate(msg.timestamp)}</span>
                        </>
                      ) : (
                        <>
                          <span className="supc-msg-agent-tag">
                            <Headphones className="h-3.5 w-3.5" /> Customer Care
                          </span>
                          <span>·</span>
                          <span>{msg.senderName || 'Specialist'}</span>
                          <span>·</span>
                          <span>{formatTicketDate(msg.timestamp)}</span>
                        </>
                      )}
                    </div>
                    <div className="supc-msg-bubble">
                      {msg.message}
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {ticket.attachments?.length > 0 && (
              <div className="pt-3 border-t border-[#1a3345]">
                <p className="text-[11px] text-[#748194] uppercase tracking-wider mb-2 font-medium">Initial Attachments</p>
                <div className="flex flex-wrap gap-2">
                  {ticket.attachments.map((att, i) => (
                    <a
                      key={i}
                      href={att.url || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="supc-summary-file text-[12px] bg-[#080c13] border border-white/[0.08] px-2.5 py-1.5 rounded-md hover:border-[#12dce5]/50 transition-colors"
                    >
                      <FileText className="h-3.5 w-3.5 text-[#12dce5]" />
                      <span className="text-[#c7d2dd]">{att.name}</span>
                      <span className="text-[#748194] text-[10px]">({formatBytes(att.size)})</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {!isClosed ? (
              <form className="supc-reply-box" onSubmit={sendReply}>
                {replyError && <p className="text-red-400 text-xs">{replyError}</p>}
                <textarea
                  className="supc-reply-textarea"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Type your reply to Customer Care..."
                  disabled={sending}
                  rows={3}
                />
                <div className="supc-reply-actions">
                  <p className="text-[11px] text-[#748194]">
                    Our Customer Care team is notified immediately.
                  </p>
                  <button
                    type="submit"
                    className="supc-btn supc-btn-primary"
                    disabled={sending || !replyText.trim()}
                  >
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Send Reply
                  </button>
                </div>
              </form>
            ) : (
              <div className="supc-reply-box py-3 text-center text-[#7c8ca1] text-[12px] bg-[#080c13] rounded-md border border-white/[0.08]">
                This ticket has been marked as {statusMeta.label.toLowerCase()}. If you need further assistance, please open a new request.
              </div>
            )}
          </div>
        </div>

        <aside className="supc-thread-sidebar">
          <div className="supc-thread-meta-card">
            <h3 className="supc-thread-meta-title">Request Information</h3>
            <div className="supc-thread-meta-row">
              <span className="supc-thread-meta-label">Reference</span>
              <span className="supc-thread-meta-val font-mono">{refText}</span>
            </div>
            <div className="supc-thread-meta-row">
              <span className="supc-thread-meta-label">Category</span>
              <span className="supc-thread-meta-val">{CATEGORY_LABELS[ticket.category] || CATEGORY_LABELS.general}</span>
            </div>
            <div className="supc-thread-meta-row">
              <span className="supc-thread-meta-label">Submitted</span>
              <span className="supc-thread-meta-val">{new Date(ticket.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div className="supc-thread-meta-row">
              <span className="supc-thread-meta-label">Last Activity</span>
              <span className="supc-thread-meta-val">{formatTicketDate(ticket.updatedAt || ticket.createdAt)}</span>
            </div>
          </div>

          <div className="supc-aside-card">
            <span className="supc-aside-icon" aria-hidden="true"><Headphones className="h-5 w-5" /></span>
            <h3 className="supc-h3">Guaranteed Response</h3>
            <p className="supc-aside-copy">Customer Care responds to all ticket replies within 1 business day.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function Support() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);

  const [tickets, setTickets] = useState([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [selectedTicketId, setSelectedTicketId] = useState(null);
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'new'

  const [step, setStep] = useState(1);
  const [mode, setMode] = useState('guided');
  const [topicId, setTopicId] = useState(null);
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [files, setFiles] = useState([]);
  const [fileError, setFileError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(null);

  const topic = useMemo(() => TOPICS.find((item) => item.id === topicId) || null, [topicId]);
  const fullName = user?.fullName || user?.name || 'You';
  const firstName = String(fullName).trim().split(/\s+/)[0] || 'there';

  const loadTickets = useCallback(async (silent = false) => {
    if (!silent) setLoadingTickets(true);
    try {
      const res = await apiFetch('/api/support/tickets', { forceRefresh: true });
      if (res?.success && Array.isArray(res.tickets)) {
        setTickets(res.tickets);
        if (res.tickets.length === 0) {
          setViewMode('new');
        } else {
          setViewMode('list');
        }
      }
    } catch {
      // Best-effort
    } finally {
      if (!silent) setLoadingTickets(false);
    }
  }, []);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    return subscribeRealtimeDomain(['notifications', 'workspace'], () => {
      loadTickets(true);
    });
  }, [loadTickets]);

  // Deep-link support: /support?ticket=<id>
  useEffect(() => {
    if (!router.isReady) return;
    if (typeof router.query.ticket === 'string' && router.query.ticket) {
      setSelectedTicketId(router.query.ticket);
      setViewMode('list');
    }
  }, [router.isReady, router.query.ticket]);

  useEffect(() => {
    scrollToTop();
  }, [step, viewMode, selectedTicketId]);

  const resetFlow = () => {
    setStep(1);
    setMode('guided');
    setTopicId(null);
    setSubject('');
    setDetails('');
    setFiles([]);
    setFileError('');
    setError('');
    setSubmitted(null);
  };

  const startNewTicket = () => {
    resetFlow();
    setSelectedTicketId(null);
    setViewMode('new');
    setStep(1);
  };

  const handleCancelNew = () => {
    resetFlow();
    if (tickets.length > 0) {
      setViewMode('list');
    } else {
      setStep(1);
    }
  };

  const chooseTopic = (nextTopic) => {
    setMode('guided');
    setTopicId(nextTopic.id);
    setSubject(nextTopic.title);
    setDetails('');
    setFiles([]);
    setFileError('');
    setError('');
    setStep(2);
  };

  const chooseDirect = () => {
    setMode('direct');
    setTopicId('direct');
    setSubject('');
    setDetails('');
    setFiles([]);
    setFileError('');
    setError('');
    setStep(2);
  };

  const addFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;
    setFileError('');

    const next = [...files];
    for (const file of incoming) {
      if (next.length >= MAX_FILES) {
        setFileError(`You can attach up to ${MAX_FILES} files.`);
        break;
      }
      const extension = `.${String(file.name).split('.').pop()?.toLowerCase() || ''}`;
      if (!ALLOWED_EXTENSIONS.includes(extension)) {
        setFileError('Only PNG, JPG, or PDF files are allowed.');
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setFileError('Attachments must be 10 MB or smaller.');
        continue;
      }
      next.push(file);
    }
    setFiles(next);
  };

  const removeFile = (index) => {
    setFiles((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
    setFileError('');
  };

  const submitTicket = async () => {
    if (!subject.trim() || !details.trim() || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const form = new FormData();
      form.append('subject', subject.trim());
      form.append('message', details.trim());
      form.append('category', mode === 'guided' ? topicId : 'direct');
      form.append('priority', 'medium');
      files.forEach((file) => form.append('attachments', file));

      const result = await apiFetch('/api/support/tickets', {
        method: 'POST',
        body: form,
        timeoutMs: 60000,
      });

      if (result.success === false) {
        throw new Error(result.message || 'Failed to send your message');
      }

      const created = result.ticket || { referenceNumber: result.referenceNumber, category: mode === 'guided' ? topicId : 'direct' };
      setSubmitted(created);
      setStep(3);
      if (result.ticket) {
        setTickets((prev) => [result.ticket, ...prev.filter((t) => t.ticketId !== result.ticket.ticketId)]);
      }
      loadTickets(true);
    } catch (err) {
      setError(err.message || 'Failed to send your message');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSuccessBack = () => {
    resetFlow();
    setViewMode('list');
    loadTickets();
  };

  const pageTitle = step === 2
    ? (mode === 'guided' && topic ? topic.complaint : DIRECT_PATH.title)
    : 'Support Center';
  const pageSubtitle = step === 2
    ? (mode === 'guided' ? 'Provide more details about your complaint.' : DIRECT_PATH.subtitle)
    : 'Get support from us. Choose a topic or send us a message.';

  const isCreatingNew = viewMode === 'new' || tickets.length === 0;

  return (
    <AuthGuard>
      <Head>
        <title>Support Center - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          {selectedTicketId ? (
            <div className="workspace-content supc-content">
              <SupportTicketDetail
                ticketId={selectedTicketId}
                onBack={() => {
                  setSelectedTicketId(null);
                  loadTickets(true);
                }}
                user={user}
              />
            </div>
          ) : !isCreatingNew ? (
            <div className="workspace-content supc-content">
              <SupportTicketList
                tickets={tickets}
                loading={loadingTickets}
                onSelectTicket={(id) => setSelectedTicketId(id)}
                onNewTicket={startNewTicket}
              />
            </div>
          ) : (
            <>
              {step !== 3 && (
                <header className="workspace-header dash-header supc-header">
                  <div className="supc-heading">
                    {(step === 2 || (step === 1 && tickets.length > 0)) && (
                      <button
                        type="button"
                        className="supc-back"
                        onClick={handleCancelNew}
                        aria-label="Back to Support Center"
                      >
                        <ArrowLeft className="h-5 w-5" />
                      </button>
                    )}
                    <div>
                      {step === 1 && (
                        <p className="dash-crumb">
                          Manage <span className="sep">/</span> Support Center
                        </p>
                      )}
                      <h1 className="dash-title supc-title">{pageTitle}</h1>
                      <p className="supc-header-sub">{pageSubtitle}</p>
                    </div>
                  </div>
                </header>
              )}

              <div className={`workspace-content supc-content ${step === 3 ? 'supc-content-success' : ''}`}>
                {step === 1 && (
                  <SupportStart onTopic={chooseTopic} onDirect={chooseDirect} />
                )}

                {step === 2 && (
                  <SupportForm
                    mode={mode}
                    topic={topic}
                    subject={subject}
                    setSubject={setSubject}
                    details={details}
                    setDetails={setDetails}
                    files={files}
                    fileError={fileError}
                    onAddFiles={addFiles}
                    onRemoveFile={removeFile}
                    onCancel={handleCancelNew}
                    onChangeTopic={resetFlow}
                    onSubmit={submitTicket}
                    submitting={submitting}
                    error={error}
                  />
                )}

                {step === 3 && (
                  <SupportSuccess
                    ticket={submitted}
                    mode={mode}
                    subject={subject}
                    details={details}
                    files={files}
                    firstName={firstName}
                    fullName={fullName}
                    onBack={handleSuccessBack}
                  />
                )}
              </div>
            </>
          )}
        </main>
      </div>
    </AuthGuard>
  );
}
