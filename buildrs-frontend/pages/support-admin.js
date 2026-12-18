import { useState, useEffect, useCallback } from 'react';
import Head from 'next/head';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, API_BASE_URL } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import { getDemoApiResponse, isDemoTourActive } from '../lib/demoFixtures';
import useToastStore from '../store/toastStore';
import CustomSelect from '../components/CustomSelect';
import { MessageSquare, User, RefreshCw, Send } from 'lucide-react';

const STATUS_OPTIONS = ['open', 'in_progress', 'resolved', 'closed'];
const STATUS_COLORS = {
  open: 'bg-yellow-500/20 text-yellow-400',
  in_progress: 'bg-[#12dce5]/15 text-[#12dce5]',
  resolved: 'bg-green-500/20 text-green-400',
  closed: 'bg-gray-500/20 text-gray-400',
};
const PRIORITY_COLORS = {
  low: 'bg-gray-500/20 text-gray-400',
  medium: 'bg-yellow-500/20 text-yellow-400',
  high: 'bg-orange-500/20 text-orange-400',
  urgent: 'bg-red-500/20 text-red-400',
};

export default function SupportAdmin() {
  const user = useAuthStore((s) => s.user);
  const [agent, setAgent] = useState(null);
  const [showLogin, setShowLogin] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [expandedId, setExpandedId] = useState(null);
  const [replyContent, setReplyContent] = useState('');
  const [sending, setSending] = useState(false);
  const toast = useToastStore();

  const loadTickets = useCallback(async () => {
    const token = getAgentToken();
    if (!token) {
      setTickets([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await agentFetch('/api/support/agent/tickets');
      // Backend returns array directly for agent tickets
      const ticketsArray = Array.isArray(data) ? data : data.tickets || [];
      setTickets(ticketsArray);
    } catch (e) {
      console.error('Failed to load tickets', e);
      // Fallback to user tickets endpoint if agent endpoint fails
      try {
        const fallback = await apiFetch('/api/support/tickets');
        const ticketsArray = Array.isArray(fallback) ? fallback : fallback.tickets || [];
        setTickets(ticketsArray);
      } catch (err) {
        setTickets([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isDemoTourActive()) {
      setAgent({ id: 'demo-support-agent', name: 'Buildrs Support' });
      return;
    }
    const saved = typeof window !== 'undefined' ? localStorage.getItem('supportAgent') : null;
    if (saved) {
      try {
        setAgent(JSON.parse(saved));
      } catch {}
    }
  }, []);

  useEffect(() => {
    if (agent) loadTickets();
  }, [agent, loadTickets]);

  useEffect(() => {
    if (!agent) return undefined;
    return subscribeRealtimeDomain(['notifications', 'support', 'workspace'], () => {
      loadTickets();
    });
  }, [agent, loadTickets]);

  const getAgentToken = () => {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem('supportAgentToken');
  };

  const agentFetch = async (path, options = {}) => {
    if (isDemoTourActive()) return getDemoApiResponse(path, options);
    const token = getAgentToken();
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    };
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.error || data.message || 'API request failed');
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError('');
    try {
      const data = await apiFetch('/api/support/agent/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      setAgent(data.agent);
      if (!isDemoTourActive()) localStorage.setItem('supportAgent', JSON.stringify(data.agent));
      if (data.token && !isDemoTourActive()) {
        localStorage.setItem('supportAgentToken', data.token);
      }
      setShowLogin(false);
      loadTickets();
    } catch (err) {
      setLoginError(err.message || 'Login failed');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      const token = getAgentToken();
      if (token) {
        await agentFetch('/api/support/agent/logout', { method: 'POST' }).catch(() => {});
      }
    } catch {}
    setAgent(null);
    if (!isDemoTourActive()) {
      localStorage.removeItem('supportAgent');
      localStorage.removeItem('supportAgentToken');
    }
  };

  const handleStatusChange = async (ticketId, status) => {
    try {
      await agentFetch(`/api/support/agent/tickets/${ticketId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      setTickets((prev) => prev.map((t) => (t.ticketId === ticketId || t._id === ticketId ? { ...t, status } : t)));
      toast.success('Status updated');
    } catch (e) {
      toast.error('Failed to update status');
    }
  };

  const handleAssign = async (ticketId) => {
    if (!agent) return;
    try {
      await agentFetch(`/api/support/agent/tickets/${ticketId}/assign`, {
        method: 'PUT',
      });
      setTickets((prev) => prev.map((t) => (t.ticketId === ticketId || t._id === ticketId ? { ...t, assignedTo: agent.id, status: 'in-progress' } : t)));
      toast.success('Ticket assigned to you');
    } catch (e) {
      toast.error('Failed to assign ticket');
    }
  };

  const handleSendReply = async (ticketId) => {
    if (!replyContent.trim()) return;
    setSending(true);
    try {
      await agentFetch(`/api/support/tickets/${ticketId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: replyContent }),
      });
      setReplyContent('');
      toast.success('Reply sent');
      loadTickets();
    } catch (e) {
      // Fallback to user endpoint if agent endpoint fails
      try {
        await apiFetch(`/api/support/tickets/${ticketId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: replyContent }),
        });
        setReplyContent('');
        toast.success('Reply sent');
        loadTickets();
      } catch (err) {
        toast.error('Failed to send reply');
      }
    } finally {
      setSending(false);
    }
  };

  const filtered = statusFilter === 'all' ? tickets : tickets.filter((t) => t.status === statusFilter);
  const counts = {
    total: tickets.length,
    open: tickets.filter((t) => t.status === 'open').length,
    in_progress: tickets.filter((t) => t.status === 'in_progress').length,
    resolved: tickets.filter((t) => t.status === 'resolved').length,
  };

  return (
    <AuthGuard>
      <Head>
        <title>Support Admin - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={null} />

        <main className="workspace-main">
          <header className="workspace-header dash-header">
            <div className="min-w-0">
              <div className="dash-crumb">
                <span>ADMIN</span>
                <span className="sep">/</span>
                <span>SUPPORT DESK</span>
              </div>
              <div className="flex items-center gap-3">
                <h1 className="dash-title">Support Admin</h1>
                {agent && (
                  <span className="rounded border border-white/[0.08] bg-[#080c13] px-2 py-0.5 font-mono text-[11px] text-[#94a3b8]">
                    <User className="w-3 h-3 inline mr-1 text-[#12dce5]" />
                    {agent.name}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              {agent ? (
                <button type="button" className="btn-workspace btn-secondary" onClick={handleLogout}>
                  Logout
                </button>
              ) : (
                <button type="button" className="btn-workspace btn-primary" onClick={() => setShowLogin(true)}>
                  Agent Login
                </button>
              )}
              <button type="button" className="btn-workspace btn-secondary" onClick={loadTickets} title="Refresh">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </header>

          <div className="workspace-content p-6">
            {showLogin && (
              <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                <div className="ws-modal p-6 w-full max-w-md">
                  <h2 className="ws-modal-title mb-4 border-b border-white/[0.06] pb-3">Agent Login</h2>
                  {loginError && <p className="text-[#ec8f8f] text-[12.5px] mb-4">{loginError}</p>}
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div>
                      <label className="ws-label">Email</label>
                      <input
                        type="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        className="ws-input"
                        required
                      />
                    </div>
                    <div>
                      <label className="ws-label">Password</label>
                      <input
                        type="password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        className="ws-input"
                        required
                      />
                    </div>
                    <div className="flex justify-end gap-2.5 pt-2">
                      <button type="button" className="btn-workspace btn-secondary" onClick={() => setShowLogin(false)}>
                        Cancel
                      </button>
                      <button type="submit" disabled={loginLoading} className="btn-workspace btn-primary disabled:opacity-50">
                        {loginLoading ? 'Logging in...' : 'Login'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {agent ? (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-white/[0.06] mb-5 rounded-lg border border-white/[0.08] bg-[#0f1521] overflow-hidden">
                  <div className="p-4">
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[#64748b]">Total Tickets</div>
                    <div className="mt-1 text-[20px] font-semibold text-[#f8fafc] tabular-nums">{counts.total}</div>
                  </div>
                  <div className="p-4">
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[#64748b]">Open</div>
                    <div className="mt-1 text-[20px] font-semibold text-[#e5b84a] tabular-nums">{counts.open}</div>
                  </div>
                  <div className="p-4">
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[#64748b]">In Progress</div>
                    <div className="mt-1 text-[20px] font-semibold text-[#12dce5] tabular-nums">{counts.in_progress}</div>
                  </div>
                  <div className="p-4">
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[#64748b]">Resolved</div>
                    <div className="mt-1 text-[20px] font-semibold text-[#56e5a9] tabular-nums">{counts.resolved}</div>
                  </div>
                </div>

                <div className="mb-4 flex gap-1.5 flex-wrap border-b border-white/[0.07] pb-3">
                  {['all', ...STATUS_OPTIONS].map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition ${
                        statusFilter === s
                          ? 'bg-[#12dce5]/15 text-[#12dce5] border border-[#12dce5]/35'
                          : 'bg-[#0f1521] text-[#94a3b8] hover:text-white border border-white/[0.08]'
                      }`}
                      onClick={() => setStatusFilter(s)}
                    >
                      {s === 'all' ? 'All' : s.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                      <span className="ml-1.5 font-mono text-[11px] opacity-70 tabular-nums">
                        {s === 'all' ? counts.total : counts[s] || 0}
                      </span>
                    </button>
                  ))}
                </div>

                {loading ? (
                  <div className="py-10 text-center text-[13px] text-[#7c8ca1]">Loading tickets...</div>
                ) : filtered.length === 0 ? (
                  <div className="workspace-card">
                    <div className="p-10 text-center text-[#7c8ca1]">
                      <MessageSquare className="w-5 h-5 mx-auto mb-2.5 text-[#64748b]" />
                      <p className="text-[13.5px] font-medium text-[#e2e8f0] mb-1">No tickets found</p>
                      <p className="text-[12px]">No support tickets match your filter.</p>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0f1521] overflow-hidden">
                    {filtered.map((ticket) => {
                      const expanded = expandedId === ticket._id;
                      return (
                        <div key={ticket._id}>
                          <button
                            type="button"
                            className="w-full text-left px-4 py-3.5 flex items-center gap-4 hover:bg-white/[0.025] transition"
                            onClick={() => setExpandedId(expanded ? null : ticket._id)}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2.5 mb-1">
                                <span className="text-[13.5px] font-semibold text-[#f8fafc] truncate">{ticket.subject}</span>
                                <span className={`px-2 py-0.5 rounded font-mono text-[10.5px] font-medium ${STATUS_COLORS[ticket.status] || ''}`}>
                                  {ticket.status?.replace('_', ' ')}
                                </span>
                                {ticket.priority && (
                                  <span className={`px-2 py-0.5 rounded font-mono text-[10.5px] font-medium ${PRIORITY_COLORS[ticket.priority] || ''}`}>
                                    {ticket.priority}
                                  </span>
                                )}
                              </div>
                              <p className="text-[12.5px] text-[#94a3b8] truncate">{ticket.description}</p>
                              <p className="font-mono text-[11px] text-[#64748b] mt-1 tabular-nums">
                                {ticket.createdAt ? new Date(ticket.createdAt).toLocaleString() : ''}
                                {ticket.assignedTo && <span className="ml-2">· Assigned: {ticket.assignedTo}</span>}
                              </p>
                            </div>
                          </button>

                          {expanded && (
                            <div className="border-t border-white/[0.06] bg-[#080c13] p-4 space-y-4">
                              <div className="flex flex-wrap gap-3 items-center">
                                <label className="text-[12px] text-[#7c8ca1]">Status:</label>
                                <div className="w-[160px]">
                                  <CustomSelect
                                    size="sm"
                                    ariaLabel="Ticket status"
                                    value={ticket.status}
                                    onChange={(val) => handleStatusChange(ticket._id, val)}
                                    options={STATUS_OPTIONS.map((s) => ({
                                      value: s,
                                      label: s.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
                                    }))}
                                  />
                                </div>
                                <button
                                  type="button"
                                  className="btn-workspace btn-secondary"
                                  onClick={() => handleAssign(ticket._id)}
                                >
                                  Assign to me
                                </button>
                              </div>

                              <div className="space-y-2.5 max-h-80 overflow-y-auto">
                                {ticket.messages?.length > 0 ? (
                                  ticket.messages.map((msg, i) => (
                                    <div key={i} className="bg-[#0f1521] rounded-md p-3 border border-white/[0.07]">
                                      <p className="font-mono text-[11px] text-[#64748b] mb-1 tabular-nums">
                                        {msg.sender || 'User'} · {msg.createdAt ? new Date(msg.createdAt).toLocaleString() : ''}
                                      </p>
                                      <p className="text-[13px] text-[#e2e8f0]">{msg.content}</p>
                                    </div>
                                  ))
                                ) : (
                                  <p className="text-[12.5px] text-[#64748b] italic">No messages yet.</p>
                                )}
                              </div>

                              <div className="flex gap-2">
                                <input
                                  value={expandedId === ticket._id ? replyContent : ''}
                                  onChange={(e) => {
                                    if (expandedId === ticket._id) setReplyContent(e.target.value);
                                  }}
                                  placeholder="Type a reply..."
                                  className="ws-input flex-1"
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                      e.preventDefault();
                                      handleSendReply(ticket._id);
                                    }
                                  }}
                                />
                                <button
                                  type="button"
                                  disabled={sending || !replyContent.trim()}
                                  className="btn-workspace btn-primary disabled:opacity-50"
                                  onClick={() => handleSendReply(ticket._id)}
                                >
                                  <Send className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <div className="workspace-card">
                <div className="p-10 text-center text-[#7c8ca1]">
                  <User className="w-6 h-6 mx-auto mb-3 text-[#64748b]" />
                  <p className="text-[15px] font-semibold text-[#f8fafc] mb-1">Agent authentication required</p>
                  <p className="text-[12.5px] mb-4">Login with your support agent credentials to access the dashboard.</p>
                  <button
                    type="button"
                    className="btn-workspace btn-primary"
                    onClick={() => setShowLogin(true)}
                  >
                    Login as Agent
                  </button>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </AuthGuard>
  );
}
