import Head from 'next/head';
import Link from 'next/link';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/router';
import { authApi } from '../lib/api';
import useAuthStore from '../store/authStore';
import useToastStore from '../store/toastStore';
import BrandLogo from '../components/BrandLogo';

const CODE_LENGTH = 6;
const RESEND_COOLDOWN_S = 30;
const EMPTY_CODE = Array(CODE_LENGTH).fill('');

export default function VerifyEmail() {
  const router = useRouter();
  const setAuth = useAuthStore((s) => s.setAuth);
  const toast = useToastStore();
  const [digits, setDigits] = useState(EMPTY_CODE);
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const inputsRef = useRef([]);

  useEffect(() => {
    if (!router.isReady) return;
    const queryEmail = typeof router.query.email === 'string' ? router.query.email.trim() : null;
    if (queryEmail) {
      try { sessionStorage.setItem('userEmail', queryEmail); } catch {}
    }
    const stored = (typeof window !== 'undefined' ? sessionStorage.getItem('userEmail') : null) || queryEmail;
    if (!stored) {
      router.replace('/signup');
      return;
    }
    setEmail(stored);
    inputsRef.current[0]?.focus();
  }, [router, router.isReady, router.query.email]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const clearCode = () => {
    setDigits(EMPTY_CODE);
    setTimeout(() => inputsRef.current[0]?.focus(), 0);
  };

  const verify = async (code) => {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const result = await authApi.verifyOTP(sessionStorage.getItem('userEmail') || email, code);
      if (result.success) {
        if (result.token) {
          localStorage.setItem('authToken', result.token);
          setAuth(result.token, result.user || null);
        }
        router.replace('/onboarding');
      } else {
        setError(result.message || 'That code is not valid. Check it and try again.');
        clearCode();
      }
    } catch (err) {
      setError(err.data?.message || 'Network error. Please try again.');
      clearCode();
    } finally {
      setSubmitting(false);
    }
  };

  const setAt = (idx, value) => {
    const next = [...digits];
    next[idx] = value;
    setDigits(next);
    return next;
  };

  const onChange = (idx, raw) => {
    const value = raw.replace(/\D/g, '');
    if (!value) {
      setAt(idx, '');
      return;
    }
    if (value.length > 1) {
      const next = [...digits];
      value.slice(0, CODE_LENGTH - idx).split('').forEach((ch, offset) => {
        next[idx + offset] = ch;
      });
      setDigits(next);
      inputsRef.current[Math.min(idx + value.length, CODE_LENGTH - 1)]?.focus();
      if (next.every(Boolean)) verify(next.join(''));
      return;
    }
    const next = setAt(idx, value);
    if (idx < CODE_LENGTH - 1) inputsRef.current[idx + 1]?.focus();
    if (next.every(Boolean)) verify(next.join(''));
  };

  const onKeyDown = (idx, e) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) inputsRef.current[idx - 1]?.focus();
    if (e.key === 'ArrowLeft' && idx > 0) inputsRef.current[idx - 1]?.focus();
    if (e.key === 'ArrowRight' && idx < CODE_LENGTH - 1) inputsRef.current[idx + 1]?.focus();
  };

  const onPaste = (e) => {
    e.preventDefault();
    const text = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, CODE_LENGTH);
    if (!text) return;
    const next = [...EMPTY_CODE];
    text.split('').forEach((ch, i) => { next[i] = ch; });
    setDigits(next);
    inputsRef.current[text.length - 1]?.focus();
    if (text.length === CODE_LENGTH) verify(text);
  };

  const onSubmit = (e) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length !== CODE_LENGTH) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    verify(code);
  };

  const resend = async () => {
    if (cooldown > 0) return;
    setError('');
    try {
      const result = await authApi.resendOTP(sessionStorage.getItem('userEmail') || email);
      if (result.success) {
        setNotice('A new code has been sent.');
        setCooldown(RESEND_COOLDOWN_S);
        clearCode();
      } else {
        setError(result.message || 'We could not send a new code. Please try again.');
      }
    } catch (err) {
      setError(err.data?.message || 'Network error. Please try again.');
    }
  };

  const complete = digits.every(Boolean);

  return (
    <>
      <Head>
        <title>Verify your email - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="signup-page auth-page">
        <div className="left-panel">
          <div className="left-bg" />
          <div className="left-overlay" />
          <div className="orb orb-blue" style={{ width: '600px', height: '600px', top: '-200px', right: '-100px', opacity: 0.3 }} />
          <div className="orb orb-cyan" style={{ width: '500px', height: '500px', bottom: '-100px', left: '-100px', opacity: 0.2 }} />

          <Link href="/" className="left-logo">
            <BrandLogo />
          </Link>

          <div className="quote">
            <div className="auth-eyebrow" style={{ marginBottom: 18 }}>
              <span className="dot" />
              Account security
            </div>
            <blockquote className="quote-text">
              Verifying your email keeps your workspace, projects and billing details protected.
            </blockquote>
          </div>
        </div>

        <div className="right-panel">
          <div className="form-wrapper">
            <Link href="/" className="mobile-logo">
              <BrandLogo />
            </Link>

            <div className="form-header">
              <div className="auth-eyebrow">
                <span className="dot" />
                Verification
              </div>
              <h1>Enter your code</h1>
              <p>
                We sent a 6-digit code to{' '}
                <strong style={{ color: '#ffffff', fontWeight: 600 }}>{email || 'your email'}</strong>.
                It expires shortly.
              </p>
            </div>

            {error && (
              <div role="alert" className="mb-4 p-3 rounded" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.5)', color: '#ec8f8f', fontSize: '14px' }}>
                {error}
              </div>
            )}
            {notice && !error && (
              <div role="status" className="mb-4 p-3 rounded" style={{ background: 'rgba(18,220,229,0.08)', border: '1px solid rgba(18,220,229,0.35)', color: '#12dce5', fontSize: '14px' }}>
                {notice}
              </div>
            )}

            <form onSubmit={onSubmit} noValidate>
              <style>{`
                .otp-row { display: grid; grid-template-columns: repeat(6, 1fr); gap: 10px; margin-bottom: 24px; }
                .otp-box {
                  width: 100%; height: 56px; text-align: center;
                  font-family: var(--figma-font-mono); font-size: 22px; font-weight: 600;
                  color: #ffffff; background: #121821;
                  border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; outline: none;
                  caret-color: #12dce5;
                  transition: border-color 0.2s, box-shadow 0.2s;
                }
                .otp-box:hover { border-color: rgba(255,255,255,0.15); }
                .otp-box:focus { border-color: #12dce5; box-shadow: 0 0 0 3px rgba(18,220,229,0.15); }
                .otp-box:disabled { opacity: 0.55; }
                @media (max-width: 380px) { .otp-row { gap: 6px; } .otp-box { height: 50px; font-size: 19px; } }
              `}</style>

              <div className="otp-row" role="group" aria-label="6-digit verification code">
                {digits.map((val, idx) => (
                  <input
                    key={idx}
                    ref={(el) => { inputsRef.current[idx] = el; }}
                    id={`otp-${idx}`}
                    type="text"
                    inputMode="numeric"
                    autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                    aria-label={`Digit ${idx + 1} of 6`}
                    maxLength={CODE_LENGTH}
                    value={val}
                    disabled={submitting}
                    onChange={(e) => onChange(idx, e.target.value)}
                    onKeyDown={(e) => onKeyDown(idx, e)}
                    onPaste={onPaste}
                    onFocus={(e) => e.target.select()}
                    className="otp-box"
                  />
                ))}
              </div>

              <button type="submit" className="btn-gradient" disabled={submitting || !complete}>
                {submitting ? 'Verifying…' : 'Verify email'}
              </button>
            </form>

            <div className="verify-footer" style={{ textAlign: 'center', marginTop: 24 }}>
              Didn&apos;t receive the code?{' '}
              <button type="button" onClick={resend} disabled={cooldown > 0}
                style={{ color: cooldown > 0 ? '#748194' : '#12dce5', textDecoration: cooldown > 0 ? 'none' : 'underline' }}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
              </button>
            </div>

            <div style={{ textAlign: 'center', marginTop: 14, fontSize: 13 }}>
              <Link href="/signup" style={{ color: '#748194' }}>Use a different email address</Link>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
