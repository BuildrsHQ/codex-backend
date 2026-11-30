import Link from 'next/link';
import Head from 'next/head';
import BrandLogo from './BrandLogo';

// Routes that are not open yet. The sidebar and in-app links are disabled
// too; this screen stops anyone who types the address directly.
export const COMING_SOON_ROUTES = new Set(['/audit', '/teams', '/debug-room']);

export default function ComingSoon() {
  return (
    <>
      <Head>
        <title>Coming soon - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>
      <div className="mdo">
        <style>{`
          .mdo { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 32px 24px; background: #0a0e15; color: #ffffff; text-align: center; }
          .mdo-card { width: 100%; max-width: 380px; }
          .mdo-brand { display: flex; justify-content: center; margin-bottom: 28px; }
          .mdo-brand img { width: 24px; height: 24px; border-radius: 8px; object-fit: contain; }
          .mdo h1 { font-size: 22px; font-weight: 700; letter-spacing: -0.01em; margin: 0 0 12px; }
          .mdo p { font-size: 14px; line-height: 1.6; color: #a9b7c4; margin: 0 0 24px; }
          .mdo-btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; height: 46px; border-radius: 10px; background: #12dce5; color: #0a0d15; font-size: 14px; font-weight: 600; text-decoration: none; }
        `}</style>
        <div className="mdo-card">
          <div className="mdo-brand">
            <BrandLogo />
          </div>
          <h1>Coming soon</h1>
          <p>This part of BuildrsHQ is not open yet. Your projects, editor and deployments are all available from the dashboard.</p>
          <Link href="/dashboard" className="mdo-btn">Go to dashboard</Link>
        </div>
      </div>
    </>
  );
}
