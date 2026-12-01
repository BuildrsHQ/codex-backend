import Head from 'next/head';
import SiteShell from '../components/SiteShell';

const COOKIES_HTML = "<p>This Cookie Notice explains how CODEX ENTERPRISE LIMITED (\"<strong>we</strong>\", \"<strong>us</strong>\" or \"<strong>our</strong>\") uses cookies and similar technologies in connection with our website and applications (the \"<strong>Service</strong>\").</p>\n<h2>What are cookies?</h2>\n<p>Cookies are small data files placed on your device when you visit a website. They help services work \u2014 for example, keeping you signed in and remembering your preferences.</p>\n<h2>What we use</h2>\n<p>We use <strong>only essential cookies and browser storage</strong>. We do not use advertising cookies, analytics cookies, social-media cookies, email pixel tags, or session-replay technology.</p>\n<p>The cookies and browser storage listed below are needed to provide the Service you request (sign-in and session security, preferences, and recovery of unsaved editor work). Because we use only essential/functional storage, we do not display a cookie-consent banner; if we add non-essential storage or trackers, we will ask for your consent first.</p>\n<table><thead><tr><th>Type</th><th>Name / Key</th><th>Purpose</th><th>Served by</th><th>Lifetime</th></tr></thead><tbody><tr><td>Essential cookie</td><td><code>auth_token</code> (httpOnly)</td><td>Keeps you signed in when using Google sign-in</td><td>Us</td><td>24 hours</td></tr><tr><td>Essential cookie</td><td>Session cookie</td><td>Server session for request handling and security</td><td>Us</td><td>Session (lost if the server restarts)</td></tr><tr><td>Browser storage (localStorage)</td><td><code>authToken</code>, <code>user</code>, subscription state</td><td>Keeps your signed-in session and UI state</td><td>Us</td><td>Until you clear it or sign out</td></tr><tr><td>Browser storage (localStorage)</td><td>Editor drafts, standup cache</td><td>Recovers unsaved editor work and cached team updates. Files that look like secrets (e.g. <code>.env</code>) are excluded from drafts.</td><td>Us</td><td>Until you clear it</td></tr><tr><td>Browser storage (localStorage)</td><td>Support-agent token</td><td>Signs in support agents to the support console</td><td>Us</td><td>Until you clear it or sign out</td></tr><tr><td>Browser storage (sessionStorage)</td><td>Signup OTP/email scraps</td><td>Prefills the signup verification step</td><td>Us</td><td>Session</td></tr></tbody></table>\n<h2>Your choices</h2>\n<ol><li><strong>Browser settings.</strong> Most browsers let you block or delete cookies and site data. Blocking the essential cookies above will prevent you from staying signed in.</li><li><strong>Sign out.</strong> Signing out clears your session tokens from the browser.</li></ol>\n<p>There are no advertising or analytics opt-outs to manage because we do not use those technologies.</p>\n<p>For more information about how we collect, use, and share information, see our Privacy Policy.</p>\n<h2>Changes</h2>\n<p>We may update this Cookie Notice from time to time. Changes take effect when posted.</p>\n<h2>Questions</h2>\n<p>Contact us at <a href=\"mailto:privacy@buildrshq.dev\">privacy@buildrshq.dev</a>.</p>\n<p>Last modified December 1, 2026.</p>\n<hr>\n<p>This document was adapted from a template prepared and made publicly available by General Legal, PC (\"General Legal\"). It is provided for general reference purposes only and does not constitute, and should not be construed as, legal advice. Use of this template does not create an attorney-client relationship with General Legal. General Legal has not reviewed, and takes no position on, any modifications made to this document or the deal terms it is used to document.</p>";
export default function Cookies() {
  return (
    <>
      <Head>
        <title>Cookie Notice — BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <SiteShell>
        {/* Hero */}
        <section className="relative overflow-hidden pt-36 pb-14 sm:pt-44">
          <div className="mkt-hero-bg" />
          <div className="relative mx-auto max-w-[860px] px-5 sm:px-8">
            <p className="mkt-eyebrow mb-6">
              <span className="dot">●</span> buildrs · legal
            </p>
            <h1 className="mkt-h1">Cookie notice.</h1>
            <p className="mkt-sub mt-6 max-w-[560px]">
              Essential cookies and browser storage only — no advertising, no analytics, no trackers.
            </p>
            <p className="mkt-mono mt-6 text-[12px] uppercase tracking-widest text-figma-text-faint">
              last modified · october 18, 2026
            </p>
          </div>
        </section>

        {/* Notice */}
        <section className="mx-auto max-w-[860px] px-5 pb-24 sm:px-8">
          <div
            className="legal-prose rounded-xl border border-[#ffffff10] bg-[#121821] p-7 sm:p-10"
            dangerouslySetInnerHTML={{ __html: COOKIES_HTML }}
          />
        </section>
      </SiteShell>
    </>
  );
}
