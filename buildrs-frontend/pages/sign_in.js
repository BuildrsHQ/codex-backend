import Head from 'next/head';
import Link from 'next/link';
import { useState, useCallback, useEffect } from 'react';
import { useRouter } from 'next/router';
import { authApi, apiFetch } from '../lib/api';
import useAuthStore from '../store/authStore';
import { rateLimit, resetRateLimit, validate, createSubmitGuard } from '../lib/security';
import useToastStore from '../store/toastStore';
import DevGate from '../components/DevGate';
import BrandLogo from '../components/BrandLogo';
import BuildrsMascot from '../components/BuildrsMascot';

function formatLatency(ms) {
  if (ms == null) return '--';
  if (ms <= 0) return '0ms';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60000);
  const secs = Math.round((ms % 60000) / 1000);
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

const submitGuard = createSubmitGuard();

export default function SignIn() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [rateLimited, setRateLimited] = useState(false);
  const [platformStats, setPlatformStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(true);
  // Second factor (required by platform security settings or an enrolled authenticator).
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [resending, setResending] = useState(false);
  const setAuth = useAuthStore((s) => s.setAuth);
  const toast = useToastStore();

  const validateField = useCallback((name, value) => {
    const rules = name === 'email' ? ['required', 'email'] : ['required', 'minLength:8'];
    const result = validate(value, rules);
    setFieldErrors(prev => {
      if (result.valid) { const n = { ...prev }; delete n[name]; return n; }
      return { ...prev, [name]: result.errors[0] };
    });
    return result.valid;
  }, []);

  const fetchPlatformStats = useCallback(async () => {
    try {
      const data = await apiFetch('/api/platform/stats', { noCache: true });
      if (data && data.success) {
        setPlatformStats(data);
      }
    } catch {
      // Silently fail — stats are non-critical
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPlatformStats();
    const interval = setInterval(fetchPlatformStats, 30000);
    return () => clearInterval(interval);
  }, [fetchPlatformStats]);

  const finishSignin = (result) => {
    resetRateLimit('signin');
    setAuth(result.token, result.user);
    // Invitation links bounce here first (?redirect=...): honor relative
    // redirects only, never absolute URLs (open-redirect guard).
    const redirect = router.query.redirect;
    if (
      result.user?.onboardingCompleted
      && typeof redirect === 'string'
      && redirect.startsWith('/')
      && !redirect.startsWith('//')
    ) {
      router.push(redirect);
    } else {
      router.push('/dashboard');
    }
  };

  const handleVerifyCode = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the 6-digit code'); return; }
    setLoading(true);
    try {
      const result = await authApi.verifySignin2FA(challenge.token, code.trim());
      if (result.success && result.token) {
        finishSignin(result);
      } else {
        setError(result.message || 'Verification failed');
        if (result.code === 'CHALLENGE_INVALID') setChallenge(null);
      }
    } catch (err) {
      setError(err.data?.message || err.message || 'Verification failed');
      if (err.data?.code === 'CHALLENGE_INVALID') setChallenge(null);
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    setError('');
    setResending(true);
    try {
      const result = await authApi.resendSignin2FA(challenge.token);
      if (result.success) toast.success(`A new code was sent to ${result.destination}`);
      else setError(result.message || 'Could not resend the code');
    } catch (err) {
      setError(err.data?.message || err.message || 'Could not resend the code');
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!submitGuard.acquire()) return;

    const emailValid = validateField('email', email);
    const passValid = validateField('password', password);
    if (!emailValid || !passValid) { submitGuard.release(); return; }

    const rl = rateLimit('signin', { maxAttempts: 5, windowMs: 300000 });
    if (!rl.allowed) {
      setRateLimited(true);
      setError(`Too many attempts. Try again in ${rl.retryAfter}s`);
      submitGuard.release();
      return;
    }

    setLoading(true);
    try {
      const result = await authApi.signin(email, password);
      if (result.success && result.requires2FA) {
        setChallenge({ token: result.challengeToken, method: result.method, destination: result.destination });
        setCode('');
      } else if (result.success && result.token) {
        finishSignin(result);
      } else if (result.requiresVerification) {
        toast.info(result.message || 'Please verify your email. Sending code...');
        sessionStorage.setItem('userEmail', result.email || email);
        try {
          const otpResult = await authApi.sendOTP(result.email || email);
          if (otpResult.success) {
            toast.success('Verification code sent');
            router.push('/verify-email');
          } else {
            toast.error(otpResult.message || 'Error sending verification code');
            setError(otpResult.message || 'Error sending verification code');
          }
        } catch (otpErr) {
          toast.error(otpErr.message || 'Error sending verification code');
          setError(otpErr.message || 'Error sending verification code');
        }
      } else {
        setError(result.message || 'Sign in failed');
      }
    } catch (err) {
      if (err.status === 401) {
        setError('Invalid email or password');
      } else if (err.data?.message) {
        setError(err.data.message);
      } else {
        setError(err.message || 'Network error. Please check if the server is running.');
      }
    } finally {
      setLoading(false);
      submitGuard.release();
    }
  };

  return (
    <DevGate title="Sign in">
      <>
      <Head>
        <title>Sign In - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="signin-page auth-page">
        <div className="left-panel">
          <div className="left-bg" />
          <div className="left-overlay" />
          <div className="orb orb-blue" style={{ width: '600px', height: '600px', top: '-200px', left: '-200px', opacity: 0.35 }} />
          <div className="orb orb-cyan" style={{ width: '500px', height: '500px', bottom: '-100px', right: '-100px', opacity: 0.25 }} />

          <Link href="/" className="left-logo">
            <BrandLogo />
          </Link>

          <div>
            <div className="auth-eyebrow" style={{ marginBottom: 24 }}>
              <span className="dot" />
              Live network
            </div>
            <div className="stats-grid">
              {[
                {
                  label: 'PRs merged today',
                  value: platformStats != null
                    ? (platformStats.prsMergedToday ?? 0).toLocaleString()
                    : (statsLoading ? '…' : '--'),
                  color: '#12dce5',
                },
                {
                  label: 'AI reviews',
                  value: platformStats != null
                    ? (platformStats.aiReviews ?? 0).toLocaleString()
                    : (statsLoading ? '…' : '--'),
                  color: '#03ba03',
                },
                {
                  label: 'Active sessions',
                  value: platformStats != null
                    ? (platformStats.activeSessions ?? 1).toLocaleString()
                    : (statsLoading ? '…' : '--'),
                  color: '#e5b84a',
                },
                {
                  label: 'Avg AI latency',
                  value: platformStats != null
                    ? formatLatency(platformStats.avgAiLatencyMs)
                    : (statsLoading ? '…' : '--'),
                  color: '#12dce5',
                },
              ].map((s, i) => (
                <div key={s.label} className="stat-card" style={{ animation: 'authFadeUp 0.5s ease-out forwards', opacity: 0, animationDelay: `${i * 100}ms` }}>
                  <div className="stat-value" style={{ color: s.color }}>{s.value}</div>
                  <div className="stat-label">{s.label}</div>
                </div>
              ))}
            </div>
            <div className="live-indicator">
              <div className="ping-dot" />
              <span>{statsLoading ? 'Loading live metrics…' : 'Live platform metrics · Updated every 30s'}</span>
            </div>
          </div>

          <div className="testimonial">
            <p>&ldquo;BuildrsHQ is the only platform that actually understands what we&apos;re building — not just what we type.&rdquo;</p>
            <div className="testimonial-author">
              <div className="testimonial-avatar">ED</div>
              <div>
                <div className="testimonial-name">Ejoymene David</div>
                <div className="testimonial-role">CEO &amp; Founder · Codex Inc</div>
              </div>
            </div>
          </div>
        </div>

        <div className="right-panel">
          <div className="form-wrapper relative">
            <div className="pointer-events-auto absolute -top-3 right-0 z-20 hidden sm:block">
              <BuildrsMascot
                variant="welcome"
                peeking
                size={72}
                speechAlign="right"
                speechText="Welcome back — let’s ship ✓"
              />
            </div>
            <Link href="/" className="mobile-logo">
              <BrandLogo />
            </Link>

            <div className="form-header">
              <div className="auth-eyebrow">
                <span className="dot" />
                BuildrsHQ account
              </div>
              <h1>Welcome back</h1>
              <p>
                Don&apos;t have an account?{' '}
                <Link href="/signup">Sign up free</Link>
              </p>
            </div>

            <div className="social-grid" style={{ gridTemplateColumns: '1fr' }}>
              <button type="button" className="btn-ghost" onClick={() => window.location.href = authApi.google()}>
                <svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
                Continue with Google
              </button>
            </div>

            <div className="divider">
              <span>or continue with email</span>
            </div>

            {challenge ? (
            <form onSubmit={handleVerifyCode} noValidate>
              {error && (
                <div className="mb-4 p-3 rounded" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.5)', color: '#ec8f8f', fontSize: '14px' }}>
                  {error}
                </div>
              )}
              <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: '14px', marginBottom: '16px' }}>
                {challenge.method === 'authenticator'
                  ? 'Enter the 6-digit code from your authenticator app.'
                  : `We sent a 6-digit code to ${challenge.destination}.`}
              </p>
              <div className="form-group">
                <label htmlFor="code" className="form-label">VERIFICATION CODE</label>
                <input
                  id="code"
                  type="text"
                  inputMode="numeric"
                  className="input-base"
                  placeholder="123456"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  autoComplete="one-time-code"
                  autoFocus
                  required
                />
              </div>
              <button type="submit" className="btn-gradient" disabled={loading}>
                {loading ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full" style={{ animation: 'spin 1s linear infinite' }} />
                ) : (
                  <>Verify →</>
                )}
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '12px', fontSize: '13px' }}>
                <button type="button" className="forgot-password" style={{ background: 'none', border: 0, cursor: 'pointer' }} onClick={() => { setChallenge(null); setError(''); }}>
                  ← Use a different account
                </button>
                {challenge.method === 'email' && (
                  <button type="button" className="forgot-password" style={{ background: 'none', border: 0, cursor: 'pointer' }} onClick={handleResendCode} disabled={resending}>
                    {resending ? 'Sending…' : 'Resend code'}
                  </button>
                )}
              </div>
            </form>
            ) : (
            <form onSubmit={handleSubmit} noValidate>
              {error && (
                <div className="mb-4 p-3 rounded" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.5)', color: '#ec8f8f', fontSize: '14px' }}>
                  {error}
                </div>
              )}
              <div className="form-group">
                <label htmlFor="email" className="form-label">EMAIL</label>
                <input
                  id="email"
                  type="email"
                  className="input-base"
                  placeholder="alex@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => validateField('email', email)}
                  autoComplete="email"
                  maxLength={254}
                  required
                />
                {fieldErrors.email && <p style={{ color: '#ec8f8f', fontSize: '12px', marginTop: '4px' }}>{fieldErrors.email}</p>}
              </div>
              <div className="form-group">
                <div className="password-row">
                  <label htmlFor="password" className="form-label">PASSWORD</label>
                  <Link href="/support" className="forgot-password">Forgot password?</Link>
                </div>
                <input
                  id="password"
                  type="password"
                  className="input-base"
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onBlur={() => validateField('password', password)}
                  autoComplete="current-password"
                  maxLength={128}
                  required
                />
                {fieldErrors.password && <p style={{ color: '#ec8f8f', fontSize: '12px', marginTop: '4px' }}>{fieldErrors.password}</p>}
              </div>
              <button type="submit" className="btn-gradient" disabled={loading || rateLimited}>
                {loading ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full" style={{ animation: 'spin 1s linear infinite' }} />
                ) : (
                  <>Sign in →</>
                )}
              </button>
            </form>
            )}

            <Link href="/support" className="support-link">
              Support agent? Sign in here →
            </Link>
          </div>
        </div>
      </div>
      </>
    </DevGate>
  );
}