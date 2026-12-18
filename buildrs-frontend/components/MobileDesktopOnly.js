import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import BrandLogo from './BrandLogo';
import BuildrsMascot from './BuildrsMascot';

// Workspace and dashboard screens are built for desktop. On phone browsers
// they are not usable, so we show a short message instead. Public marketing
// pages and the auth screens stay available on phones.
const PHONE_UA = /Android.+Mobile|iPhone|iPod|Windows Phone|BlackBerry|Opera Mini|IEMobile/i;
const PHONE_ALLOWED = new Set([
  '/',
  '/pricing',
  '/features',
  '/integrations',
  '/blog',
  '/blog/[slug]',
  '/privacy',
  '/terms',
  '/sign_in',
  '/signup',
  '/verify-email',
]);

export default function MobileDesktopOnly({ children }) {
  const router = useRouter();
  const [isPhone, setIsPhone] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const ua = window.navigator.userAgent || '';
    // Phones, tablets (including iPad, which reports a Mac user-agent in
    // desktop mode) and phones in desktop mode: a touch screen whose short
    // side is tablet-sized. Windows touch laptops are excluded.
    const touchDevice = (window.navigator.maxTouchPoints || 0) > 0;
    const shortSide = Math.min(window.screen.width, window.screen.height);
    const tabletLike = touchDevice && shortSide <= 1024 && !/Windows NT/i.test(ua);
    setIsPhone(PHONE_UA.test(ua) || tabletLike);
  }, []);

  const path = (router.pathname || '/').replace(/\/$/, '') || '/';
  const blocked = isPhone && !PHONE_ALLOWED.has(path);

  if (!blocked) return <>{children}</>;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <style>{`
        .mdo { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 32px 24px; background: #0a0e15; color: #ffffff; text-align: center; }
        .mdo-card { width: 100%; max-width: 380px; }
        .mdo-icon { width: 64px; height: 64px; margin: 0 auto 24px; border-radius: 16px; display: flex; align-items: center; justify-content: center; background: #121821; border: 1px solid rgba(255,255,255,0.08); color: #12dce5; }
        .mdo h1 { font-size: 22px; font-weight: 700; letter-spacing: -0.01em; margin: 0 0 12px; }
        .mdo p { font-size: 14px; line-height: 1.6; color: #a9b7c4; margin: 0 0 12px; }
        .mdo-steps { text-align: left; margin: 24px 0; padding: 18px 20px; background: #121821; border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; }
        .mdo-steps li { font-size: 13.5px; color: #a9b7c4; line-height: 1.5; margin-bottom: 8px; }
        .mdo-steps li:last-child { margin-bottom: 0; }
        .mdo-btn { width: 100%; height: 46px; border-radius: 10px; border: none; background: #12dce5; color: #0a0d15; font-size: 14px; font-weight: 600; cursor: pointer; }
        .mdo-btn.secondary { background: transparent; color: #a9b7c4; border: 1px solid rgba(255,255,255,0.12); margin-top: 10px; }
        .mdo-foot { margin-top: 28px; font-size: 12px; color: #748194; }
        .mdo-brand { display: flex; justify-content: center; margin-bottom: 28px; }
        .mdo-brand img { width: 24px; height: 24px; border-radius: 8px; object-fit: contain; }
      `}</style>
      <div className="mdo">
        <div className="mdo-card">
          <div className="mdo-brand">
            <BrandLogo />
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 18 }}>
            <BuildrsMascot
              variant="welcome"
              size={104}
              showSpeech
              speechText="Open me on a laptop or desktop!"
            />
          </div>
          <h1>Continue on a computer</h1>
          <p>
            The BuildrsHQ workspace is built for larger screens, so it isn&apos;t available on phones yet.
          </p>
          <ol className="mdo-steps" style={{ listStyle: 'decimal', paddingLeft: 36 }}>
            <li>Open BuildrsHQ on a laptop or desktop browser.</li>
            <li>Sign in with the same account.</li>
            <li>Your dashboard, projects and deployments are all there.</li>
          </ol>
          <button type="button" className="mdo-btn" onClick={copyLink}>
            {copied ? 'Link copied' : 'Copy link to open on desktop'}
          </button>
          <button type="button" className="mdo-btn secondary" onClick={() => router.push('/')}>
            Back to home
          </button>
          <p className="mdo-foot">Sign-in and the public website work on mobile.</p>
        </div>
      </div>
    </>
  );
}
