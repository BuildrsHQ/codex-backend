import 'xterm/css/xterm.css';
import '../styles/design-tokens.css';
import '../styles/globals.css';
import '../styles/workspace.css';
import '../styles/figma.css';
import '../styles/marketing.css';
import '../styles/onboarding.css';
import '../styles/dashboard-onboarding.css';
import '../styles/auth.css';
import '../styles/workspace-unslop.css';
import { Inter, Roboto_Mono } from 'next/font/google';
import ErrorBoundary from '../components/ErrorBoundary';
import { ToastContainer } from '../components/Toast';
import NotificationProvider from '../components/NotificationProvider';
import MobileDesktopOnly from '../components/MobileDesktopOnly';
import SeasonalEffects from '../components/SeasonalEffects';
import ComingSoon, { COMING_SOON_ROUTES } from '../components/ComingSoon';
import { useRouter } from 'next/router';
import { scrubEvent, scrubBreadcrumb } from '../lib/sentryPii';

// Sentry crash diagnostics — DSN-gated: without NEXT_PUBLIC_SENTRY_DSN this
// block is skipped and the app behaves exactly as before. Browser-only, since
// the server render must not start a client. Every event and breadcrumb passes
// through lib/sentryPii.js first: no bodies, cookies, query strings, emails or
// tokens leave the page (docs/legal/privacy-policy.md).
if (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_SENTRY_DSN) {
  // eslint-disable-next-line global-require
  const Sentry = require('@sentry/react');
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || 'development',
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE || undefined,
    tracesSampleRate: parseFloat(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE || '0'),
    sendDefaultPii: false,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
  window.Sentry = Sentry;
}

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const robotoMono = Roboto_Mono({ subsets: ['latin'], variable: '--font-roboto-mono', display: 'swap' });

function MyApp({ Component, pageProps }) {
  const router = useRouter();
  const comingSoon = COMING_SOON_ROUTES.has(router.pathname);
  return (
    <ErrorBoundary>
      <div className={`${inter.variable} ${robotoMono.variable} ${inter.className}`}>
        <NotificationProvider>
          <MobileDesktopOnly>
            {comingSoon ? <ComingSoon /> : <Component {...pageProps} />}
          </MobileDesktopOnly>
          <SeasonalEffects />
          <ToastContainer />
        </NotificationProvider>
      </div>
    </ErrorBoundary>
  );
}

export default MyApp;
