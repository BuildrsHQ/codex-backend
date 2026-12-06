import Head from 'next/head';
import Link from 'next/link';
import { motion } from 'framer-motion';
import SiteShell from '../components/SiteShell';
import BuildrsMascot from '../components/BuildrsMascot';
import WorkflowDemo from '../components/WorkflowDemo';
import {
  ScrollReveal,
  StaggerChildren,
  StaggerItem,
  ParticleField,
  MouseGlow,
  MagneticButton,
} from '../components/AnimationKit';

const STACK = [
  {
    name: 'Workspace',
    status: 'live',
    badge: 'CRDT · yjs',
    desc: 'Co-edit files with live cursors and presence — conflict-free.',
  },
  {
    name: 'AI pair',
    status: 'live',
    badge: 'Groq · Gemini',
    desc: 'An assistant with real memory of your codebase, not a paste-in tab.',
  },
  {
    name: 'Terminal',
    status: 'live',
    badge: 'xterm · sandbox',
    desc: 'Run, debug, and test in a secure in-browser sandbox.',
  },
  {
    name: 'Tasks',
    status: 'live',
    badge: 'roles · kanban',
    desc: 'Plan, assign, and track work two tabs away from the code.',
  },
  {
    name: 'Specs',
    status: 'live',
    badge: 'contracts · verification',
    desc: 'Executable acceptance specs verified automatically against your real codebase.',
  },
  {
    name: 'Deployments',
    status: 'live',
    badge: 'docker · .buildrshq.dev',
    desc: 'Ship full-stack apps to isolated containers with live logs and self-healing.',
  },
  {
    name: 'Integrations',
    status: 'live',
    badge: 'github · figma · mcp',
    desc: 'Connect your repositories and Figma designs directly into your build flow.',
  },
  {
    name: 'Support agents',
    status: 'live',
    badge: 'ai · tickets',
    desc: 'Get contextual help with full visibility into your active workspace.',
  },
];

const BUILD = [
  {
    icon: '⌥',
    title: 'Code editor',
    tag: 'LSP · multi-cursor',
    desc: 'An editor with language intelligence, inline AI completions, and a virtual file system.',
  },
  {
    icon: 'AI',
    title: 'AI pair programmer',
    tag: 'memory · refactor',
    desc: 'Explains code, writes tests, and refactors against your real repository context.',
  },
  {
    icon: '>_',
    title: 'Sandbox terminal',
    tag: 'xterm · gated exec',
    desc: 'Full shell in the browser with command gating — experiment without risk.',
  },
  {
    icon: '⌘',
    title: 'Source control',
    tag: 'PRs · diffs',
    desc: 'Pull requests, reviews, and diffs rendered inside the workspace, not a separate app.',
  },
];

const COLLAB = [
  {
    num: '01',
    title: 'Design-to-code sync',
    desc: 'Pull real Figma frames and typography directly into your workspace without OAuth setup friction.',
  },
  {
    num: '02',
    title: 'Spec verification',
    desc: 'Every task binds to concrete checks so AI changes are validated before you merge.',
  },
  {
    num: '03',
    title: 'Self-healing deploys',
    desc: 'Live Docker containers stream build and runtime logs, with automatic agent diagnosis on failure.',
  },
  {
    num: '04',
    title: 'Team spaces (coming soon)',
    desc: 'Shared workspaces, debug rooms, and org-wide RBAC are staged right behind our solo developer launch.',
  },
];

const RUN = [
  {
    tag: 'projects',
    title: 'Everything in scope',
    desc: 'Projects, tasks, specs, and deployments tracked in one surface you can ship an entire app through.',
  },
  {
    tag: 'billing',
    title: 'Paid how you pay',
    desc: 'Paystack and Flutterwave — localized rails for developers in Africa, Asia, and everywhere.',
  },
  {
    tag: 'security',
    title: 'Production-ready',
    desc: 'JWT + OAuth, verified billing webhooks, isolated branch runs, and container resource limits.',
  },
];

const SHIPPED_APPS = [
  {
    name: 'ClaCord',
    url: 'https://clacord.buildrshq.dev/',
    domain: 'clacord.buildrshq.dev',
    image: '/shipped/clacord.png',
    tag: 'Community Chat',
    desc: 'Private servers, channels, invite codes, and live persistent group messaging.',
  },
  {
    name: 'Gamify',
    url: 'https://gamify.buildrshq.dev/',
    domain: 'gamify.buildrshq.dev',
    image: '/shipped/gamify.png',
    tag: 'Play-Money Casino',
    desc: 'Six classic casino games with play-money stakes, daily challenges, and weekly leaderboards.',
  },
];

const WHY = [
  {
    num: '01',
    title: 'Spec-driven, approval-gated agents',
    desc: 'Agents run from a spec in an isolated branch and stage a changeset you review. Nothing touches your files until you approve — and every diff, check and decision is logged.',
  },
  {
    num: '02',
    title: 'Kill the switch-tax',
    desc: 'Developers lose up to 40% of their week juggling disconnected tools. Buildrs keeps editor, specs, AI, and deploy in one place.',
  },
  {
    num: '03',
    title: 'Real-time by design',
    desc: 'Live build streams, WebSocket status updates, and instant previews are baked into the core loop.',
  },
  {
    num: '04',
    title: 'Global and secure',
    desc: 'Paystack and Flutterwave with verified webhooks. Priced transparently for solo builders everywhere.',
  },
];

export default function Index() {
  return (
    <>
      <Head>
        <title>BuildrsHQ — Spec-driven Agents with Approval Gate</title>
        <meta
          name="description"
          content="Spec-driven AI agents that run in isolated branches. Review proposed changes, approve or reject before they merge. Built for technical founders and devs who need verifiable automation."
        />
        <link rel="icon" href="/buildrs.png" />
        <meta name="google-site-verification" content="NInX_C65m0qT6XHwkGnzhfNT-uR1ZbkUdm6BhFJNTVc" />
      </Head>

      <SiteShell>
        <MouseGlow />
        <ParticleField count={20} />
        {/* ── Hero ─────────────────────────────────────────── */}
        <section className="relative overflow-hidden pt-24 pb-12 sm:pt-28 sm:pb-14">
          <div className="mkt-hero-bg" />
          <div className="mkt-dots" />
          <div className="relative mx-auto max-w-[1200px] px-5 sm:px-8">
            <motion.div
              className="max-w-[700px]"
              initial={{ opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            >
              <p className="mkt-eyebrow mb-7">
                <span className="dot">●</span> buildrs · spec-driven agents with approval gate
              </p>
              <h1 className="mkt-h1">
                Spec-driven agents.{' '}
                <span className="accent">Your approval</span> before they touch main.
              </h1>
              <p className="mkt-sub mt-7 max-w-[560px]">
                Buildrs runs AI agents in isolated branches from your spec. They propose changes
                you review and approve — nothing merges without checks and your sign-off. Editor,
                terminal, git, Figma sync, and live deploys live in one workspace, built for solo builders.
              </p>
              <div className="mt-9 flex flex-row flex-nowrap items-center gap-2.5 sm:gap-3">
                <MagneticButton strength={0.15}>
                  <Link href="/signup" className="mkt-btn mkt-btn-primary whitespace-nowrap !px-4 sm:!px-6 !py-2.5 sm:!py-3 !text-[13.5px] sm:!text-[15px]">
                    Start building <span className="mkt-arrow">→</span>
                  </Link>
                </MagneticButton>
                <Link href="/demo" className="mkt-btn whitespace-nowrap !px-4 sm:!px-6 !py-2.5 sm:!py-3 !text-[13.5px] sm:!text-[15px]">
                  Explore the platform <span className="mkt-arrow">↗</span>
                </Link>
              </div>
              <p className="mkt-mono mt-8 text-xs text-figma-text-faint">
                free plan · no credit card · ready in under a minute
              </p>
            </motion.div>
          </div>
        </section>

        {/* ── Live strip ───────────────────────────────────── */}
        <section className="relative border-y border-[#ffffff0f]">
          <div className="pointer-events-none relative mx-auto max-w-[1200px] px-5 sm:px-8">
            <div className="pointer-events-auto absolute -top-[56px] right-8 z-20 hidden md:block">
              <BuildrsMascot
                variant="welcome"
                peeking
                size={96}
                speechText="Nothing touches main without you ✓"
              />
            </div>
          </div>
          <StaggerChildren className="mx-auto grid max-w-[1200px] grid-cols-2 gap-px px-5 py-0 sm:px-8 lg:grid-cols-4" stagger={0.08}>
            {[
              { k: '10+', v: 'tools replaced by one workspace', note: 'github · slack · figma · notion' },
              { k: '2', v: 'payment rails · Paystack · Flutterwave', note: 'priced in USD & NGN, paid locally' },
              { k: '0', v: 'merge conflicts on live co-edits', note: 'yjs CRDT conflict resolution' },
              { k: '24/7', v: 'AI pair programmer, always on', note: 'groq + google generative ai' },
            ].map((s) => (
              <StaggerItem key={s.k}>
                <div className="px-2 py-8 sm:px-4">
                  <p className="mkt-num text-3xl text-white sm:text-4xl">{s.k}</p>
                  <p className="mt-3 text-[13px] leading-snug text-[#a9b7c4]">{s.v}</p>
                  <p className="mkt-mono mt-2 text-[10.5px] text-figma-text-faint">{s.note}</p>
                </div>
              </StaggerItem>
            ))}
          </StaggerChildren>
        </section>

        {/* ── The stack ────────────────────────────────────── */}
        <section className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8">
          <ScrollReveal>
            <div className="mb-10 flex items-end justify-between gap-6">
              <div>
                <p className="mkt-eyebrow mb-4">
                  <span className="dot">●</span> buildrs · the stack
                </p>
                <h2 className="mkt-h2">One workspace, every layer.</h2>
              </div>
              <p className="mkt-mono hidden text-[11px] uppercase tracking-widest text-figma-text-faint lg:block">
                click a layer
              </p>
            </div>
          </ScrollReveal>

          <StaggerChildren className="mkt-grid grid-cols-1 md:grid-cols-2" stagger={0.06}>
            {STACK.map((s) => (
              <StaggerItem key={s.name}>
                <Link href="/features" className="mkt-cell group block h-full">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="mkt-h3 flex items-center gap-3">
                      <span className="mkt-mono text-sm text-figma-text-faint">▸</span>
                      {s.name}
                    </h3>
                    <span className={`mkt-pill ${s.status}`}>{s.status}</span>
                  </div>
                  <p className="mt-3 text-[13.5px] leading-relaxed text-[#a9b7c4]">
                    <span className="mkt-mono text-[10.5px] uppercase tracking-widest text-[#748194]">it can: </span>
                    {s.desc}
                  </p>
                  <p className="mkt-mono mt-4 text-[10.5px] uppercase tracking-widest text-figma-text-faint">
                    {s.badge}
                  </p>
                </Link>
              </StaggerItem>
            ))}
          </StaggerChildren>
        </section>

        {/* ── Build ────────────────────────────────────────── */}
        <section className="mx-auto max-w-[1200px] px-5 pb-24 sm:px-8">
          <ScrollReveal>
            <div className="mb-10">
              <p className="mkt-eyebrow mb-4">
                <span className="dot">●</span> build
              </p>
              <h2 className="mkt-h2 max-w-[640px]">
                Every surface you need to write and ship code.
              </h2>
            </div>
          </ScrollReveal>
          <StaggerChildren className="grid gap-px overflow-hidden rounded-xl border border-[#ffffff10] bg-[#ffffff10] sm:grid-cols-2" stagger={0.08}>
            {BUILD.map((b) => (
              <StaggerItem key={b.title}>
                <div className="group h-full bg-[#121821] p-7 transition-colors hover:bg-[#161d29]">
                  <div className="mkt-mono mb-5 flex h-9 w-9 items-center justify-center rounded-md border border-[#ffffff10] text-[13px] text-[#12dce5]">
                    {b.icon}
                  </div>
                  <h3 className="mkt-h3">{b.title}</h3>
                  <p className="mkt-mono mt-1 text-[10.5px] uppercase tracking-widest text-figma-text-faint">{b.tag}</p>
                  <p className="mt-3 text-[13.5px] leading-relaxed text-[#a9b7c4]">{b.desc}</p>
                </div>
              </StaggerItem>
            ))}
          </StaggerChildren>
        </section>

        {/* ── Collaborate ──────────────────────────────────── */}
        <section className="border-y border-[#ffffff0f] bg-[#0a0d15]">
          <div className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8">
            <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr]">
              <div>
                <ScrollReveal>
                  <p className="mkt-eyebrow mb-4">
                    <span className="dot">●</span> workflow
                  </p>
                </ScrollReveal>
                <ScrollReveal delay={0.1}>
                  <h2 className="mkt-h2">Shipped live, from the first commit.</h2>
                </ScrollReveal>
                <ScrollReveal delay={0.2}>
                  <p className="mkt-sub mt-5 max-w-[420px]">
                    Every step stays connected in real time — from Figma designs and spec contracts to live subdomains.
                  </p>
                </ScrollReveal>
                <div className="mt-8 rounded-lg border border-[#ffffff10] bg-[#121821] p-5">
                  <div className="mkt-live mb-3">
                    <span className="dot" />
                    <span className="mkt-mono text-[11px] uppercase tracking-widest text-[#748194]">
                      live build pipeline · acme/core
                    </span>
                  </div>
                  <div className="space-y-2">
                    {[
                      ['figma', 'synced hero + pricing frames', '#12dce5'],
                      ['spec', '12/12 checks passing', '#56e5a9'],
                      ['agent', 'staged branch diff for review', '#e5b84a'],
                      ['deploy', 'live on acme.buildrshq.dev', '#12dce5'],
                    ].map(([name, act, color]) => (
                      <div key={name} className="flex items-center gap-3 text-[13px]">
                        <span
                          className="mkt-mono flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold text-[#0a0d15]"
                          style={{ background: color }}
                        >
                          {name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="mkt-mono text-[#a9b7c4]">{name}</span>
                        <span className="mkt-mono text-figma-text-faint">{act}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <StaggerChildren className="grid gap-px overflow-hidden rounded-xl border border-[#ffffff10] bg-[#ffffff10] sm:grid-cols-2" stagger={0.08}>
                {COLLAB.map((c) => (
                  <StaggerItem key={c.num}>
                    <div className="bg-[#121821] p-7 h-full transition-colors hover:bg-[#161d29]">
                      <p className="mkt-num text-sm text-[#12dce5]">{c.num}</p>
                      <h3 className="mkt-h3 mt-4">{c.title}</h3>
                      <p className="mt-3 text-[13.5px] leading-relaxed text-[#a9b7c4]">{c.desc}</p>
                    </div>
                  </StaggerItem>
                ))}
              </StaggerChildren>
            </div>
          </div>
        </section>

        {/* ── Run / production ─────────────────────────────── */}
        <section className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8">
          <ScrollReveal>
            <div className="mb-10">
              <p className="mkt-eyebrow mb-4">
                <span className="dot">●</span> run
              </p>
              <h2 className="mkt-h2 max-w-[680px]">The platform your builds actually ship on.</h2>
              <p className="mkt-sub mt-5 max-w-[560px]">
                Projects, billing, and deployments that hold up under real load — never a bolt-on afterthought.
              </p>
            </div>
          </ScrollReveal>
          <StaggerChildren className="grid gap-px overflow-hidden rounded-xl border border-[#ffffff10] bg-[#ffffff10] md:grid-cols-3" stagger={0.08}>
            {RUN.map((r) => (
              <StaggerItem key={r.title}>
                <div className="bg-[#121821] p-7 h-full transition-colors hover:bg-[#161d29]">
                  <p className="mkt-mono text-[10.5px] uppercase tracking-widest text-[#748194]">{r.tag}</p>
                  <h3 className="mkt-h3 mt-4">{r.title}</h3>
                  <p className="mt-3 text-[13.5px] leading-relaxed text-[#a9b7c4]">{r.desc}</p>
                </div>
              </StaggerItem>
            ))}
          </StaggerChildren>

          <div className="mkt-term mt-8">
            <div className="mkt-term-bar">
              <span className="dot" />
              <span className="dot" />
              <span className="dot" />
              <span className="title mkt-mono">buildrs — live status</span>
              <span className="mkt-live ml-auto">
                <span className="dot" />
                <span className="text-[11px] capitalize text-[#12dce5]">live</span>
              </span>
            </div>
            <div className="mkt-term-body grid gap-x-8 gap-y-1 sm:grid-cols-2">
              <div><span className="d">next.js</span> · edge rendering</div>
              <div><span className="d">yjs</span> · conflict-free editing</div>
              <div><span className="d">xterm.js</span> · sandboxed shell</div>
              <div><span className="d">paystack</span> · <span className="d">flutterwave</span> · verified webhooks</div>
              <div><span className="d">mongo</span> · audit-logged</div>
              <div><span className="ok">● buildrshq.dev — stable</span></div>
            </div>
          </div>
        </section>

        {/* ── Why ──────────────────────────────────────────── */}
        <section className="border-t border-[#ffffff0f]">
          <div className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8">
            <ScrollReveal>
              <div className="mb-12">
                <p className="mkt-eyebrow mb-4">
                  <span className="dot">●</span> why buildrs
                </p>
                <h2 className="mkt-h2">Designed for builders who ship.</h2>
              </div>
            </ScrollReveal>
            <StaggerChildren className="grid gap-x-16 gap-y-12 md:grid-cols-2" stagger={0.08}>
              {WHY.map((w) => (
                <StaggerItem key={w.num}>
                  <div className="flex gap-6 border-t border-[#ffffff10] pt-6">
                    <p className="mkt-num text-sm text-figma-text-faint">{w.num}</p>
                    <div>
                      <h3 className="mkt-h3">{w.title}</h3>
                      <p className="mt-2.5 text-[14px] leading-relaxed text-[#a9b7c4]">{w.desc}</p>
                    </div>
                  </div>
                </StaggerItem>
              ))}
            </StaggerChildren>
          </div>
        </section>

        {/* ── Shipped on Buildrs ───────────────────────────── */}
        <section className="mx-auto max-w-[1200px] px-5 pb-24 sm:px-8">
          <ScrollReveal>
            <div className="mb-10">
              <p className="mkt-eyebrow mb-4">
                <span className="dot">●</span> shipped on buildrs
              </p>
              <h2 className="mkt-h2">Real apps, shipped by real builders.</h2>
              <p className="mkt-sub mt-4 max-w-[560px]">
                Built, reviewed, and deployed live on BuildrsHQ subdomains.
              </p>
            </div>
          </ScrollReveal>
          <StaggerChildren className="grid grid-cols-1 gap-6 md:grid-cols-2" stagger={0.1}>
            {SHIPPED_APPS.map((app) => (
              <StaggerItem key={app.name}>
                <a
                  href={app.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mkt-card group flex h-full flex-col overflow-hidden rounded-2xl border border-[#ffffff14] bg-[#0a1019] transition-all hover:border-[#12dce5]/45"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-[#ffffff10] bg-[#060910]">
                    <img
                      src={app.image}
                      alt={`${app.name} — shipped on BuildrsHQ`}
                      className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.02]"
                    />
                  </div>
                  <div className="flex flex-1 flex-col justify-between p-6">
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <h3 className="mkt-h3 text-white">{app.name}</h3>
                          <span className="mkt-mono rounded bg-[#12dce5]/10 px-2 py-0.5 text-[10.5px] text-[#12dce5]">
                            {app.tag}
                          </span>
                        </div>
                        <span className="mkt-link-arrow">↗</span>
                      </div>
                      <p className="mt-2.5 text-[13.5px] leading-relaxed text-[#a9b7c4]">{app.desc}</p>
                    </div>
                    <p className="mkt-mono mt-4 text-[11.5px] text-[#748194] group-hover:text-[#12dce5]">
                      {app.domain}
                    </p>
                  </div>
                </a>
              </StaggerItem>
            ))}
          </StaggerChildren>
        </section>

        {/* ── Final CTA ────────────────────────────────────── */}
        <section className="relative overflow-hidden border-t border-[#ffffff0f]">
          <div className="mkt-hero-bg" />
          <div className="relative mx-auto max-w-[1200px] px-5 py-28 text-center sm:px-8">
            <ScrollReveal>
              <div className="mb-5 flex justify-center">
                <BuildrsMascot variant="welcome" size={92} />
              </div>
              <p className="mkt-eyebrow mb-6">
                <span className="dot">●</span> get started
              </p>
            </ScrollReveal>
            <ScrollReveal delay={0.1}>
              <h2 className="text-6xl font-bold mx-auto max-w-[640px]">Pick a layer. Start there.</h2>
            </ScrollReveal>
            <ScrollReveal delay={0.2}>
              <p className="mkt-sub mx-auto mt-5 max-w-[440px]">
                One workspace, no credit card, no migration project. Your first build is minutes away.
              </p>
            </ScrollReveal>
            <ScrollReveal delay={0.3}>
              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <MagneticButton strength={0.15}>
                  <Link href="/signup" className="mkt-btn mkt-btn-primary !px-7 !py-3 !text-[15px]">
                    Start building <span className="mkt-arrow">→</span>
                  </Link>
                </MagneticButton>
                <Link href="/features" className="mkt-btn !px-7 !py-3 !text-[15px]">
                  See the features
                </Link>
              </div>
            </ScrollReveal>
          </div>
        </section>

      </SiteShell>
    </>
  );
}