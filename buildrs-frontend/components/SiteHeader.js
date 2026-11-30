import Link from 'next/link';
import { useState } from 'react';
import BrandLogo from './BrandLogo';

const NAV = [
  { href: '/features', label: 'Product' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/integrations', label: 'Integrations' },
  { href: '/blog', label: 'Blog' },
];

export default function SiteHeader() {
  const [open, setOpen] = useState(false);
  // Waitlist now lives in its own deployable app — set
  // NEXT_PUBLIC_WAITLIST_URL to its deployed URL (falls back to home).
  const waitlistUrl = process.env.NEXT_PUBLIC_WAITLIST_URL || '/';

  return (
    <header className="mkt-header">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="flex h-14 items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <BrandLogo />
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="mkt-nav-link rounded-md px-3.5 py-1.5"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="hidden items-center gap-2 md:flex">
            <Link
              href="/sign_in"
              className="mkt-nav-link rounded-md px-3.5 py-1.5"
            >
              Sign in
            </Link>
            <Link href={waitlistUrl} className="mkt-btn mkt-btn-primary !py-1.5 !px-4 !text-[13px]">
              Start Free <span className="mkt-arrow">→</span>
            </Link>
          </div>

          <button
            type="button"
            aria-label="Toggle navigation"
            onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-[#ffffff10] text-white md:hidden"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              {open ? (
                <path d="M3 3l10 10M13 3L3 13" />
              ) : (
                <path d="M2 4h12M2 8h12M2 12h12" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-[#ffffff10] bg-[#0f131c] md:hidden">
          <div className="mx-auto max-w-[1200px] px-5 py-4">
            <div className="flex flex-col gap-1">
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="rounded-md px-3 py-2.5 text-sm text-[#a9b7c4] hover:bg-white/5 hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
              <div className="h-px bg-[#ffffff10] my-2" />
              <Link
                href="/sign_in"
                onClick={() => setOpen(false)}
                className="rounded-md px-3 py-2.5 text-sm text-[#a9b7c4]"
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                onClick={() => setOpen(false)}
                className="mt-1 rounded-md px-3 py-2.5 text-center text-sm font-medium text-[#0a0d15]"
                style={{ background: '#12dce5' }}
              >
                Start free →
              </Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}