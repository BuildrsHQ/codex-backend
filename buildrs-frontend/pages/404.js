import { useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Search, Info, ArrowLeft, Home, HelpCircle } from 'lucide-react';
import BrandLogo from '../components/BrandLogo';
import BuildrsMascot from '../components/BuildrsMascot';
import useAuthStore from '../store/authStore';

export default function Custom404() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const [query, setQuery] = useState('');

  const homeHref = user ? '/dashboard' : '/';

  const handleSearch = (e) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    router.push(`/dashboard?q=${encodeURIComponent(q)}`);
  };

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push(homeHref);
    }
  };

  return (
    <>
      <Head>
        <title>404 — Page Not Found · BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="min-h-screen w-full bg-[#070b13] text-white flex flex-col justify-between selection:bg-[#12dce5]/30 selection:text-white relative overflow-hidden font-sans p-4 sm:p-6 lg:p-8">
        {/* Subtle Ambient Glows */}
        <div
          className="pointer-events-none absolute inset-0 z-0 opacity-40"
          style={{
            background:
              'radial-gradient(ellipse 60% 40% at 50% 12%, rgba(18, 220, 229, 0.08), transparent 70%), radial-gradient(ellipse 40% 30% at 50% 50%, rgba(18, 220, 229, 0.04), transparent 60%)',
          }}
          aria-hidden="true"
        />

        {/* Top Status Strip */}
        <header className="relative z-10 mx-auto w-full max-w-5xl">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-[#0c121d]/85 px-4 py-2.5 shadow-sm backdrop-blur-md text-[11px] sm:text-[12px] font-mono">
            {/* Left Status */}
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-[#f59e0b] shadow-[0_0_8px_rgba(245,158,11,0.6)]" />
              <span className="font-semibold text-white tracking-wide">HTTP 404 STATUS</span>
              <span className="text-[#52637a]">/</span>
              <span className="text-[#94a3b8]">Resource Not Found</span>
            </div>

            {/* Right Status */}
            <div className="flex items-center gap-2">
              <span className="text-[#64748b]">System Status:</span>
              <span className="text-[#94a3b8] font-medium">Normal</span>
              <span className="text-[#52637a]">·</span>
              <span className="inline-block h-2 w-2 rounded-full bg-[#10b981] shadow-[0_0_8px_rgba(16,185,129,0.7)]" />
              <span className="text-[#10b981] font-medium tracking-wide">All Services Online</span>
            </div>
          </div>
        </header>

        {/* Middle Content */}
        <main className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center py-10 text-center">
          {/* Subtle Logo Link */}
          <Link href={homeHref} className="mb-4 inline-flex hover:opacity-90 transition">
            <BrandLogo />
          </Link>

          <BuildrsMascot
            variant="lost"
            size={116}
            showSpeech
            speechText="404 — even my AST scanner couldn’t find this route."
            className="mb-4 mt-2"
          />

          {/* Error Pill Badge */}
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#12dce5]/35 bg-[#12dce5]/[0.08] px-3.5 py-1 text-[11px] font-mono uppercase tracking-wider text-[#12dce5] shadow-[0_0_18px_rgba(18,220,229,0.15)]">
            <Info className="h-3 w-3" />
            <span>ERROR 404</span>
          </div>

          {/* Huge 404 Heading */}
          <h1 className="select-none my-1 text-[110px] sm:text-[150px] md:text-[170px] font-extrabold tracking-tighter leading-none bg-gradient-to-b from-white via-[#d2e0ea] to-[#596d80] bg-clip-text text-transparent drop-shadow-[0_12px_40px_rgba(0,0,0,0.8)]">
            404
          </h1>

          {/* Page Title & Subtitle */}
          <h2 className="text-[24px] sm:text-[30px] font-bold tracking-tight text-white">
            Page Not Found
          </h2>
          <p className="mt-2 text-[13px] sm:text-[14px] leading-relaxed text-[#9aaeba] max-w-md">
            Sorry, the page you are looking for doesn’t exist, or is temporarily unavailable.
          </p>

          {/* Search Box & Helpful Links */}
          <div className="mt-8 w-full rounded-2xl border border-white/[0.09] bg-[#0c121e]/90 p-4 shadow-[0_14px_44px_rgba(0,0,0,0.45)] backdrop-blur-md">
            <form onSubmit={handleSearch} className="relative w-full">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#748194]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search pages, resources, or help...."
                className="w-full h-11 pl-10 pr-4 rounded-xl border border-white/[0.08] bg-[#121927] text-[13px] text-white placeholder:text-[#5d6f85] focus:border-[#12dce5]/60 focus:bg-[#141d2e] focus:outline-none transition"
              />
            </form>

            <div className="mt-3.5 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-left">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#748194]">
                HELPFUL LINKS:
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#c7d2dd] hover:border-white/20 hover:bg-white/[0.08] hover:text-white transition"
                >
                  <Home className="h-3 w-3 text-[#12dce5]" />
                  Home
                </Link>
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#c7d2dd] hover:border-white/20 hover:bg-white/[0.08] hover:text-white transition"
                >
                  Dashboard
                </Link>
                <Link
                  href="/support"
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#c7d2dd] hover:border-white/20 hover:bg-white/[0.08] hover:text-white transition"
                >
                  <HelpCircle className="h-3 w-3 text-[#c084fc]" />
                  Help Centre
                </Link>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3 w-full max-w-sm">
            <Link
              href={homeHref}
              className="flex-1 min-w-[140px] h-12 rounded-xl bg-[#12dce5] hover:bg-[#68f7ff] text-[#0a0d15] text-[14px] font-semibold transition-all shadow-[0_4px_22px_rgba(18,220,229,0.3)] hover:shadow-[0_4px_28px_rgba(18,220,229,0.45)] inline-flex items-center justify-center gap-2"
            >
              <span>Return Home</span>
            </Link>
            <button
              type="button"
              onClick={handleBack}
              className="flex-1 min-w-[120px] h-12 rounded-xl border border-white/10 bg-[#121927] hover:bg-[#1a2335] hover:border-white/20 text-white text-[14px] font-semibold transition-all inline-flex items-center justify-center gap-2 shadow-sm"
            >
              <ArrowLeft className="h-4 w-4 text-[#9aaeba]" />
              <span>Back</span>
            </button>
          </div>
        </main>

        {/* Bottom Footer Strip */}
        <footer className="relative z-10 mx-auto w-full max-w-5xl border-t border-white/[0.06] pt-4 pb-2">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 text-[11px] text-[#748194] font-mono">
            <div>
              <span>Error Code: 404</span>
              <span className="mx-2">·</span>
              <span>Status: Resource Not Found</span>
            </div>
            <div className="flex items-center gap-3">
              <Link href="/support?topic=broken_link" className="hover:text-white transition">
                Report broken link
              </Link>
              <span>·</span>
              <Link href="/support" className="hover:text-white transition">
                System Status
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}
