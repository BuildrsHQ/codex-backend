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
  const [shake, setShake] = useState(false);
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

  const reset = () => {
    setDigits(EMPTY_CODE);
    setTimeout(() => inputsRef.current[0]?.focus(), 0);
  };

  const failWith = (message) => {
    toast.error(message);
    setShake(true);
    setTimeout(() => setShake(false), 450);
    reset();
  };

  const verify = async (code) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const result = await authApi.verifyOTP(sessionStorage.getItem('userEmail') || email, code);
      if (result.success) {
        if (result.token) {
          localStorage.setItem('authToken', result.token);
          setAuth(result.token, result.user || null);
        }
        toast.success('Email verified');
        router.replace('/onboarding');
      } else {
        failWith(result.message || 'That code is not valid. Please try again.');
      }
    } catch (err) {
      failWith(err.data?.message || 'Network error. Please try again.');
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
      // Typing over a filled box or a paste that carries several digits.
      const next = [...digits];
      value.slice(0, CODE_LENGTH - idx).split('').forEach((ch, offset) => {
        next[idx + offset] = ch;
      });
      setDigits(next);
      const last = Math.min(idx + value.length, CODE_LENGTH - 1);
      inputsRef.current[last]?.focus();
      if (next.every(Boolean)) verify(next.join(''));
      return;
    }
    const next = setAt(idx, value);
    if (idx < CODE_LENGTH - 1) inputsRef.current[idx + 1]?.focus();
    if (next.every(Boolean)) verify(next.join(''));
  };

  const onKeyDown = (idx, e) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputsRef.current[idx - 1]?.focus();
    }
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
    inputsRef.current[Math.min(text.length, CODE_LENGTH) - 1]?.focus();
    if (text.length === CODE_LENGTH) verify(text);
  };

  const onSubmit = (e) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length !== CODE_LENGTH) {
      toast.error('Enter the 6-digit code from your email');
      return;
    }
    verify(code);
  };

  const resend = async () => {
    if (cooldown > 0) return;
    try {
      const result = await authApi.resendOTP(sessionStorage.getItem('userEmail') || email);
      if (result.success) {
        toast.success('A new code is on its way');
        setCooldown(RESEND_COOLDOWN_S);
        reset();
      } else {
        toast.error(result.message || 'Could not send a new code');
      }
    } catch (err) {
      toast.error(err.data?.message || 'Network error. Please try again.');
    }
  };

  const filled = digits.filter(Boolean).length;

  return (
    <>
      <Head>
        <title>Verify your email - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="otp-page">
        <style>{`
          .otp-page {
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px;
            background:
              radial-gradient(900px 500px at 50% -10%, rgba(18,220,229,0.10), transparent 60%),
              #0a0e15;
            color: #ffffff;
          }
          .otp-card {
            width: 100%;
            max-width: 440px;
            background: #121821;
            border: 1px solid rgba(255,255,255,0.08);
            border-radius: 20px;
            padding: 40px 36px 32px;
            text-align: center;
            box-shadow: 0 24px 60px rgba(0,0,0,0.35);
            animation: otpFadeUp 0.45s ease-out;
          }
          .otp-brand { display: flex; justify-content: center; margin-bottom: 28px; }
          .otp-badge {
            width: 64px; height: 64px; margin: 0 auto 20px;
            border-radius: 16px;
            display: flex; align-items: center; justify-content: center;
            background: rgba(18,220,229,0.10);
            border: 1px solid rgba(18,220,229,0.30);
            color: #12dce5;
          }
          .otp-title { font-size: 22px; font-weight: 700; letter-spacing: -0.01em; margin: 0 0 8px; }
          .otp-sub { font-size: 14px; line-height: 1.6; color: #a9b7c4; margin: 0; }
          .otp-email {
            display: inline-block; margin-top: 6px;
            font-family: var(--figma-font-mono);
            font-size: 14px; color: #12dce5;
            word-break: break-all;
          }
          .otp-change {
            display: block; margin: 10px auto 0;
            background: none; border: none; color: #748194;
            font-size: 12.5px; text-decoration: underline; text-underline-offset: 3px;
            cursor: pointer;
          }
          .otp-row {
            display: flex; justify-content: center; gap: 10px;
            margin: 30px 0 26px;
          }
          .otp-row.shake { animation: otpShake 0.42s; }
          .otp-box {
            width: 48px; height: 58px;
            text-align: center;
            font-family: var(--figma-font-mono);
            font-size: 24px; font-weight: 700;
            color: #ffffff;
            background: #0d1219;
            border: 1px solid rgba(255,255,255,0.10);
            border-radius: 12px;
            outline: none;
            caret-color: #12dce5;
            transition: border-color 0.18s, box-shadow 0.18s, background 0.18s;
          }
          .otp-box:focus {
            border-color: rgba(18,220,229,0.70);
            box-shadow: 0 0 0 3px rgba(18,220,229,0.14);
          }
          .otp-box.filled { border-color: rgba(18,220,229,0.35); }
          .otp-box:disabled { opacity: 0.6; }
          .otp-submit {
            width: 100%; height: 46px;
            border: none; border-radius: 12px; cursor: pointer;
            font-size: 15px; font-weight: 600; color: #0a0e15;
            background: linear-gradient(135deg, #12dce5, #3b82f6);
            transition: opacity 0.18s, transform 0.18s;
          }
          .otp-submit:disabled { opacity: 0.45; cursor: not-allowed; }
          .otp-submit:not(:disabled):hover { transform: translateY(-1px); }
          .otp-footer { margin-top: 22px; font-size: 13px; color: #748194; }
          .otp-resend {
            background: none; border: none; cursor: pointer;
            color: #12dce5; font-size: 13px; font-weight: 600;
            text-decoration: underline; text-underline-offset: 3px;
          }
          .otp-resend:disabled { color: #748194; cursor: default; text-decoration: none; }
          .otp-hint { margin-top: 18px; font-size: 12px; color: #596476; }
          @keyframes otpFadeUp {
            from { opacity: 0; transform: translateY(10px); }
            to { opacity: 1; transform: translateY(0); }
          }
          @keyframes otpShake {
            0%, 100% { transform: translateX(0); }
            20% { transform: translateX(-8px); }
            40% { transform: translateX(8px); }
            60% { transform: translateX(-5px); }
            80% { transform: translateX(5px); }
          }
          @media (max-width: 420px) {
            .otp-card { padding: 32px 20px 26px; }
            .otp-box { width: 42px; height: 52px; font-size: 21px; }
            .otp-row { gap: 7px; }
          }
        `}</style>

        <div className="otp-card">
          <Link href="/" className="otp-brand" style={{ textDecoration: 'none' }}>
            <BrandLogo />
          </Link>

          <div className="otp-badge" aria-hidden="true">
            <svg width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.75" viewBox="0 0 24 24">
              <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
              <polyline points="22,6 12,13 2,6" />
            </svg>
          </div>

          <h1 className="otp-title">Enter your code</h1>
          <p className="otp-sub">We sent a 6-digit code to</p>
          {email && <span className="otp-email">{email}</span>}
          <button type="button" className="otp-change" onClick={() => router.push('/signup')}>
            Wrong email? Change it
          </button>

          <form onSubmit={onSubmit}>
            <div className={`otp-row${shake ? ' shake' : ''}`}>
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
                  className={`otp-box${val ? ' filled' : ''}`}
                />
              ))}
            </div>

            <button type="submit" className="otp-submit" disabled={submitting || filled < CODE_LENGTH}>
              {submitting ? 'Verifying…' : 'Verify and continue'}
            </button>
          </form>

          <p className="otp-footer">
            Didn&apos;t get it?{' '}
            <button type="button" className="otp-resend" onClick={resend} disabled={cooldown > 0}>
              {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
            </button>
          </p>
          <p className="otp-hint">Check your spam folder if it doesn&apos;t arrive within a minute.</p>
        </div>
      </div>
    </>
  );
}
