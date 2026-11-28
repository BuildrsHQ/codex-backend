import Head from 'next/head';
import Image from 'next/image';
import Link from 'next/link';
import {
  Activity,
  Bot,
  Briefcase,
  Check,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  Figma,
  FileCode2,
  FolderKanban,
  GitBranch,
  Layers,
  Lock,
  MessageSquare,
  Plug2,
  Rocket,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
  Users,
  Video,
  Zap,
} from 'lucide-react';
import SiteShell from '../components/SiteShell';
import {
  ScrollReveal,
  StaggerChildren,
  StaggerItem,
  ParticleField,
  MouseGlow,
  MagneticButton,
  GlowCard,
} from '../components/AnimationKit';

const HERO_PILLS = [
  { icon: Bot, label: 'Github' },
  { icon: Code2, label: 'AI Development' },
  { icon: Plug2, label: 'Integrations' },
  { icon: Users, label: 'Team Collaboration' },
  { icon: GitBranch, label: 'Deploy' },
];

const PILLARS = [
  {
    icon: Bot,
    title: 'AI Development',
    items: [
      { icon: Sparkles, label: 'Pair Programming' },
      { icon: FileCode2, label: 'Code Review' },
      { icon: Terminal, label: 'Debugging' },
      { icon: Database, label: 'Codebase Memory' },
      { icon: Cpu, label: 'Sandbox Execution' },
    ],
  },
  {
    icon: Users,
    title: 'Team Collaboration',
    items: [
      { icon: Code2, label: 'Live Code Editing' },
      { icon: FolderKanban, label: 'Projects & Tasks' },
      { icon: MessageSquare, label: 'Team Chat' },
      { icon: Video, label: 'Video Standups' },
      { icon: Activity, label: 'Activity Tracking' },
    ],
  },
  {
    icon: Plug2,
    title: 'Ecosystem Integration',
    items: [
      { icon: GitBranch, label: 'GitHub' },
      { icon: MessageSquare, label: 'Slack' },
      { icon: Users, label: 'Discord' },
      { icon: Layers, label: 'Notion' },
      { icon: Figma, label: 'Figma' },
    ],
  },
];

const PIPELINE_CHAIN = [
  { label: 'Design Handoff', tone: 'neutral' },
  { label: 'Smart Planning', tone: 'neutral' },
  { label: 'AI Building', tone: 'cyan' },
  { label: 'Live Teesting', tone: 'neutral' },
  { label: 'Review', tone: 'green' },
  { label: 'Team Collaboration', tone: 'purple' },
  { label: 'Version History', tone: 'neutral' },
  { label: 'Instant Launch', tone: 'solid-green' },
];

const PIPELINE_STEPS = [
  {
    step: 'STEP 01',
    icon: Figma,
    iconTone: 'text-[#c795e8] border-[#8a38f5]/30 bg-[#8a38f5]/10',
    title: 'Design-to-Code Pipeline',
    desc: "Authenticate design tool with OAuth and inspect live frames directly. One click transforms auto-layouts and token styles into production Tailwind + React/Vue/Svelte components.",
    badgeTitle: 'Always in Sync',
    badgeSub: 'Change a button or header in Figma and your working app updates automatically.',
    badgeTone: 'text-[#56e5a9]',
  },
  {
    step: 'STEP 02',
    icon: Bot,
    iconTone: 'text-[#12dce5] border-[#12dce5]/30 bg-[#12dce5]/10',
    title: 'Intelligent AI Builders',
    desc: 'Delegate full-stack architectural modules to specialized AI agents. Audit their step-by-step reasoning tree, review terminal logs, and enforce human sign-off before changes apply.',
    badgeTitle: 'Custom Directions',
    badgeSub: 'Prompt in plain everyday language: "Make the checkout button sticky on mobile."',
    badgeTone: 'text-[#12dce5]',
  },
  {
    step: 'STEP 03',
    icon: CheckCircle2,
    iconTone: 'text-[#56e5a9] border-[#03ba03]/30 bg-[#03ba03]/10',
    title: 'Continuous Validation',
    desc: 'Every file alteration is executed inside an ephemeral test runner. Automatic Vitest suites, TypeScript linting, and accessibility audits confirm code health before git commits exist',
    badgeTitle: 'Pixel Perfect',
    badgeSub: 'Automatic side-by-side inspection ensures your live app looks identical to your design.',
    badgeTone: 'text-[#56e5a9]',
  },
  {
    step: 'STEP 04',
    icon: Users,
    iconTone: 'text-[#c795e8] border-[#8a38f5]/30 bg-[#8a38f5]/10',
    title: 'Multiplayer & Github',
    desc: 'Live presence for pair debugging with teammates. Automatically dispatch structured GitHub Pull Requests with architectural changelogs and launch preview edge staging environments.',
    badgeTitle: 'Instant Sharing',
    badgeSub: 'Send a live interactive preview link to stakeholders for instant approval.',
    badgeTone: 'text-[#c7d2dd]',
  },
];

const DIFF_PREVIEW = [
  { no: '14', type: 'del', code: '- const invoice = await stripe.invoices.retrieve(event.data.object.id);' },
  { no: '15', type: 'add', code: '+ const { data: invoice, error } = await validateAndParseInvoice(event.payload);' },
  { no: '16', type: 'add', code: '+ if (error) return new Response("Signature Verification Failed", { status: 400 });' },
];

const RELIABILITY_PILLS = [
  { icon: ShieldCheck, label: 'Instant Loading', tone: 'text-[#12dce5]' },
  { icon: Lock, label: 'Encrypted & Safe', tone: 'text-[#56e5a9]' },
  { icon: Zap, label: '99.9% Uptime', tone: 'text-[#c7d2dd]' },
];

const SOLUTIONS = [
  {
    icon: Code2,
    title: 'Freelancers & Devs',
    desc: '10x shipping velocity. Turn Figma design specs into fully functioning full-stack client deliverable within hours instead of weeks.',
    bullets: ['Direct Figma file sync', 'Pixel-perfect visual fidelity', 'Interactive prototype sharing'],
    cta: 'Explore Designer Tools',
    ctaTone: 'text-[#12dce5]',
    href: '/signup',
  },
  {
    icon: Rocket,
    title: 'Startup Founders',
    desc: 'Launch your MVPs and validate new product ideas in days, not months, without hiring an expensive engineering team.',
    bullets: ['10x faster time-to-market', 'One-click live hosting', 'Instant customer feedback'],
    cta: 'Explore Founder Workflows',
    ctaTone: 'text-[#12dce5]',
    href: '/features',
  },
  {
    icon: FolderKanban,
    title: 'Product Managers',
    desc: 'Keep your design team and engineering team aligned in a single shared source of truth with zero lost context.',
    bullets: ['Visual change reviews', 'Real-time team commenting', 'Clear version history'],
    cta: 'Explore Team Workspaces',
    ctaTone: 'text-[#c7d2dd]',
    href: '/demo',
  },
  {
    icon: Briefcase,
    title: 'Agencies & Teams',
    desc: 'Deliver high-impact client web apps and digital experiences in record time while giving clients an easy way to sign off.',
    bullets: ['White-label client reviews', 'Enterprise-grade security', 'Multiple team workspaces'],
    cta: 'Explore Agency Solutions',
    ctaTone: 'text-[#56e5a9]',
    href: '/integrations',
  },
];

const PRICING_TIERS = [
  {
    name: 'Developer',
    tag: 'FREE',
    tagTone: 'text-[#748194]',
    blurb: 'Open-source contributors, students, evaluation.',
    price: '$0',
    period: '/month',
    cta: 'Start Free',
    href: '/signup',
    featured: false,
    bullets: [
      'Credits: Local models only (Ollama, LM Studio)',
      'Sandbox: Unlimited Web Containers, no cloud compute',
      'Agent Jobs: 1 local job, 5-min timeout',
      'Debug rooms: Viewer-only',
      'Specs: Read-only .spec.md',
      'Deploys: 1 subdomain, sleeps after 15m',
    ],
  },
  {
    name: 'Pro',
    tag: 'INDIVIDUAL',
    tagTone: 'text-[#12dce5]',
    blurb: 'Solo professional developers coding daily',
    price: '$20',
    period: '/month',
    cta: 'Upgrade to Pro',
    href: '/signup',
    featured: false,
    bullets: [
      'Credits: Unlimited Auto Mode',
      'Sandbox: +10hrs/mo cloud microVM',
      '10 hrs/month cloud compute',
      'Agent Jobs: 1 cloud job, 15-min timeout',
      'Debug rooms: 1 host room, 2 peers, voice',
      'Specs: Full SDD engine, AST checks',
      'Deploys: 3 subdomains with SSL'
    ],
  },
  {
    name: 'Pro+',
    badge: 'MOST POPULAR',
    tag: 'POWER USER',
    tagTone: 'text-[#12dce5]',
    blurb: 'Power users running continues agents, large refactors',
    price: '$60',
    period: '/month',
    cta: 'Upgrade to Pro+',
    href: '/signup',
    featured: true,
    bullets: [
      'Credits: $70/mo pool (-3.5x Pro)',
      'Sandbox: +50 hrs/mo, priority queue',
      'Agent Jobs: 3 parallel jobs, 30-min timeout',
      'Debug rooms: 3 host rooms, 4 peers, voice',
      'Specs: Real-time AST drift detection',
      'Deploys: 10 subdomains, 30-day log retention',
    ],
  },
  {
    name: 'Team Standard',
    tag: 'COLLABORATIVE',
    tagTone: 'text-[#12dce5]',
    blurb: 'Engineering teams of 2-15 seats',
    price: '$40',
    period: '/user/month',
    cta: 'Start a Team',
    href: '/contact',
    featured: false,
    bullets: [
      'Credits: $40/seat pooled org-wide',
      'Sandbox: +25hrs/seat/mo pooled',
      'Agent Jobs: 2 jobs/seat, shared Kanban + HITL',
      'Debug rooms: Unlimited, 4 peers/room',
      'Specs: Shared org.spec library',
      'Admin: RBAC, org privacy mode, 20 deploys',
    ],
  },
  {
    name: 'Team Premium',
    tag: 'HIGH VELOCITY',
    tagTone: 'text-[#12dce5]',
    blurb: 'High-throughput orgs with heavy agent workflows.',
    price: '$120',
    period: '/user/month',
    cta: 'Go Premium',
    href: '/contact',
    featured: false,
    bullets: [
      'Credits: $200/seat pooled (5x Standard)',
      'Sandbox: +120hrs/seat, pre-warmed, zero cold-boot',
      'Agent Jobs: 5 jobs/seat, Priority dispatch 60-min timeout',
      'Debug rooms: 8 peers, session recording',
      'Specs: Multi-repo / monorepo AST drift',
      'Admin: SSO, free admin seats, audit log',
    ],
  },
  {
    name: 'Enterprise',
    tag: 'CUSTOM',
    tagTone: 'text-[#12dce5]',
    blurb: 'Large regulated organization needing custom security & SLAs',
    price: 'Custom',
    period: '',
    cta: 'Talk to Sales',
    href: '/contact',
    featured: false,
    bullets: [
      'Compute: Air-gapped microVM clusters or self-hosted VPC',
      'Models: Custom fine-tuned or private Bedrock/Azure endpoints',
      'Security: SCIM provisioning, isolated vector DB',
      'Support: Dedicated account manager, 99.9 SLA',
    ],
  },
];

const TESTIMONIALS = [
  {
    quote:
      '“Before BuildrsHQ, turning designs into working screens took weeks of back-and-forth reviews and endless tickets. Now our design team connects Figma, the AI builds the interactions, and we launch in days. It completely changed our pace.”',
    avatar: '/marchus-chen.png',
    name: 'Marcus Chen',
    role: 'Product Lead, HyperScale Systems',
  },
  {
    quote:
      "“What gives me peace of mind is the visual review step. You're never blind to what's happening. You see the live preview, click  through every button yourself, and approve when you're 100% happy with how it works.”",
    avatar: '/elena.png',
    name: 'Elena Rostova',
    role: 'Co-Founder & Creative Director, OrbitFlow',
  },
];

function SectionHeader({ eyebrow, title, subtitle }) {
  return (
    <div className="mx-auto max-w-[720px] text-center">
      <ScrollReveal>
        <p className="mkt-eyebrow mb-4 inline-flex items-center gap-2 rounded-full border border-[#ffffff14] bg-[#121821]/85 px-3.5 py-1">
          <span className="dot">●</span> {eyebrow}
        </p>
      </ScrollReveal>
      <ScrollReveal delay={0.08}>
        <h2 className="mkt-h2">{title}</h2>
      </ScrollReveal>
      {subtitle && (
        <ScrollReveal delay={0.16}>
          <p className="mkt-sub mx-auto mt-4 max-w-[580px]">{subtitle}</p>
        </ScrollReveal>
      )}
    </div>
  );
}

export default function Index() {
  return (
    <>
      <Head>
        <title>BuildrsHQ — Your Entire Development Workflow. One Workspace.</title>
        <meta
          name="description"
          content="Build, collaborate, and ship from one workspace. Spec-driven AI agents in isolated branches, real-time CRDT co-editing, sandboxed terminal, and strict human-in-the-loop oversight."
        />
        <link rel="icon" href="/buildrs.png" />
        <meta
          name="google-site-verification"
          content="NInX_C65m0qT6XHwkGnzhfNT-uR1ZbkUdm6BhFJNTVc"
        />
      </Head>

      <SiteShell>
        <MouseGlow />
        <div className="relative">
          <ParticleField count={20} />

          {/* ── Hero ─────────────────────────────────────────── */}
          <section className="relative overflow-hidden pt-32 pb-16 sm:pt-40 sm:pb-24">
            <Image
              src="/hero-team.png"
              alt=""
              aria-hidden="true"
              fill
              priority
              sizes="100vw"
              className="pointer-events-none object-cover object-center opacity-60"
              style={{
                filter: 'brightness(2.1) contrast(1.25) saturate(1.1)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(10,13,21,0.58) 0%, rgba(12,18,28,0.48) 45%, rgba(10,13,21,0.92) 92%, #0a0d15 100%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse at 50% 42%, rgba(10,13,21,0.55) 0%, transparent 70%)',
              }}
            />
            <div className="mkt-hero-bg" />
            <div className="mkt-dots" />

            <div className="relative mx-auto max-w-[1200px] px-5 sm:px-8">
              <div className="mx-auto max-w-[780px] text-center">
                <ScrollReveal>
                  <p className="mkt-eyebrow mb-6 inline-flex items-center gap-2 rounded-full border border-[#ffffff1f] bg-[#0a0d15]/75 px-3.5 py-1.5 backdrop-blur-sm">
                    <span className="dot">●</span> buildrshq · unified development workspace
                  </p>
                </ScrollReveal>

                <ScrollReveal delay={0.1}>
                  <h1 className="mkt-h1 drop-shadow-[0_4px_24px_rgba(0,0,0,0.65)]">
                    Your Entire Development
                    <br />
                    Workflow. <span className="accent">One workspace.</span>
                  </h1>
                </ScrollReveal>

                <ScrollReveal delay={0.2}>
                  <p className="mkt-sub mx-auto mt-6 max-w-[580px] text-[#d5dee7] drop-shadow-[0_2px_12px_rgba(0,0,0,0.7)]">
                    Stop juggling fragmented tabs. BuildrsHQ unites AI pair programming,
                    spec-driven branch agents, real-time CRDT co-editing, terminal, and git into
                    one command center.
                  </p>
                </ScrollReveal>

                <ScrollReveal delay={0.3}>
                  <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                    <MagneticButton strength={0.15}>
                      <Link
                        href="/signup"
                        className="mkt-btn mkt-btn-primary !px-6 !py-3 !text-[15px]"
                      >
                        Start Building Free <span className="mkt-arrow">→</span>
                      </Link>
                    </MagneticButton>
                    <Link
                      href="/"
                      className="mkt-btn bg-[#0a0d15]/75 !px-6 !py-3 !text-[15px] backdrop-blur-sm"
                    >
                      Explore BuildrsHQ <span className="mkt-arrow">↗</span>
                    </Link>
                  </div>
                </ScrollReveal>
              </div>
            </div>
          </section>

          {/* ── Hero Integration Strip ───────────────────────── */}
          <div className="border-y border-[#ffffff0f] bg-[#0a0d15] py-5">
            <StaggerChildren
              className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-center gap-2.5 px-5 sm:gap-3.5 sm:px-8"
              stagger={0.06}
            >
              {HERO_PILLS.map((pill) => {
                const Icon = pill.icon;
                return (
                  <StaggerItem key={pill.label}>
                    <div className="inline-flex items-center gap-2 rounded-lg border border-[#ffffff12] bg-[#121821] px-4 py-2 text-xs text-[#c7d2dd] transition-colors hover:border-[#12dce5]/40 hover:text-white">
                      <Icon className="h-3.5 w-3.5 text-[#12dce5]" />
                      <span>{pill.label}</span>
                    </div>
                  </StaggerItem>
                );
              })}
            </StaggerChildren>
          </div>

          {/* ── 3-Column Pillars ─────────────────────────────── */}
          <section className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8">
            <SectionHeader
              eyebrow="core pillars"
              title="Build, Collaborate, and Ship from One Workspace"
              subtitle="Stop switching between tools. BuildersHQ brings AI development, real-time teamwork, and key integration together so your team can ship faster."
            />

            <StaggerChildren className="mt-14 grid gap-5 md:grid-cols-3" stagger={0.08}>
              {PILLARS.map((pillar) => {
                const HeaderIcon = pillar.icon;
                return (
                  <StaggerItem key={pillar.title} className="h-full">
                    <GlowCard className="h-full" glowColor="rgba(18,220,229,0.12)">
                      <div className="flex h-full flex-col rounded-xl border border-[#ffffff10] bg-[#121821] p-6 transition-colors hover:border-[#12dce5]/35">
                        <div className="mb-5 flex items-center gap-3">
                          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#ffffff14] bg-[#0a0d15] text-[#12dce5]">
                            <HeaderIcon className="h-4 w-4" />
                          </span>
                          <h3 className="mkt-h3">{pillar.title}</h3>
                        </div>

                        <ul className="flex-1 space-y-3 rounded-lg border border-[#ffffff0a] bg-[#0a0d15] p-4">
                          {pillar.items.map((item) => {
                            const ItemIcon = item.icon;
                            return (
                              <li
                                key={item.label}
                                className="flex items-center gap-2.5 text-[13px] text-[#a9b7c4]"
                              >
                                <ItemIcon className="h-3.5 w-3.5 shrink-0 text-[#12dce5]" />
                                <span>{item.label}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </GlowCard>
                  </StaggerItem>
                );
              })}
            </StaggerChildren>
          </section>

          {/* ── 4-Column Pipeline ────────────────────────────── */}
          <section className="border-t border-[#ffffff0f] py-24">
            <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
              <SectionHeader
                eyebrow="how it works"
                title="A Streamlined Process from Vector Layer to Deployment"
                subtitle="Eliminate the broken chain of tickets, ad-hoc terminal runs, unreviewed AI code snippets, and endless context loss. Everything happens in a single synchronized timeline"
              />

              <ScrollReveal delay={0.2}>
                <div className="mt-10 flex flex-wrap items-center justify-center gap-2">
                  {PIPELINE_CHAIN.map((node, idx) => (
                    <div key={node.label} className="flex items-center gap-2">
                      <span
                        className={`mkt-mono rounded-md border px-2.5 py-1 text-[11px] ${node.tone === 'solid-green'
                          ? 'border-[#03ba03]/50 bg-[#03ba03]/20 text-[#56e5a9]'
                          : node.tone === 'cyan'
                            ? 'border-[#12dce5]/35 bg-[#12dce5]/10 text-[#12dce5]'
                            : node.tone === 'green'
                              ? 'border-[#03ba03]/35 bg-[#03ba03]/10 text-[#56e5a9]'
                              : node.tone === 'purple'
                                ? 'border-[#8a38f5]/35 bg-[#8a38f5]/10 text-[#c795e8]'
                                : 'border-[#ffffff14] bg-[#121821] text-[#c7d2dd]'
                          }`}
                      >
                        {node.label}
                      </span>
                      {idx < PIPELINE_CHAIN.length - 1 && (
                        <span className="mkt-mono text-xs text-[#748194]">→</span>
                      )}
                    </div>
                  ))}
                </div>
              </ScrollReveal>

              <StaggerChildren
                className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4"
                stagger={0.08}
              >
                {PIPELINE_STEPS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <StaggerItem key={item.step} className="h-full">
                      <div className="flex h-full flex-col rounded-xl border border-[#ffffff10] bg-[#121821] p-6 transition-colors hover:border-[#12dce5]/35 hover:bg-[#161d29]">
                        <span
                          className={`mb-4 flex h-9 w-9 items-center justify-center rounded-lg border ${item.iconTone}`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <p className="mkt-mono text-[10px] uppercase tracking-widest text-[#748194]">
                          {item.step}
                        </p>
                        <h3 className="mkt-h3 mt-2">{item.title}</h3>
                        <p className="mt-3 flex-1 text-[13px] leading-relaxed text-[#a9b7c4]">
                          {item.desc}
                        </p>
                        <div className="mt-5 rounded-lg border border-[#ffffff0d] bg-[#0a0d15] p-3">
                          <p className={`mkt-mono text-[11px] font-medium ${item.badgeTone}`}>
                            {item.badgeTitle}
                          </p>
                          <p className="mt-1 text-[11px] text-[#748194]">{item.badgeSub}</p>
                        </div>
                      </div>
                    </StaggerItem>
                  );
                })}
              </StaggerChildren>
            </div>
          </section>

          {/* ── 2x2 Asymmetric Bento Grid ────────────────────── */}
          <section className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8">
            <SectionHeader
              eyebrow="built for engineering rigor"
              title="Designed so Anyone can Build with Confidence"
              subtitle="Built without the usual complexity, with everything you need to create and ship in one place"
            />

            <div className="mt-14 space-y-5">
              {/* Row 1: 7 + 5 */}
              <div className="grid gap-5 lg:grid-cols-12">
                <ScrollReveal direction="left" className="lg:col-span-7">
                  <div className="flex h-full flex-col justify-between rounded-xl border border-[#ffffff10] bg-[#121821] p-6 sm:p-7">
                    <div>
                      <p className="mkt-eyebrow mb-3 inline-flex items-center gap-2 rounded-full border border-[#ffffff14] bg-[#0a0d15] px-3 py-1">
                        <span className="dot">●</span> human verification
                      </p>
                      <h3 className="mkt-h3 text-xl">Strict Human-in-the-Loop Oversight</h3>
                      <p className="mt-2.5 max-w-[520px] text-[13.5px] leading-relaxed text-[#a9b7c4]">
                        AI agents propose architectural changes through a visual diff
                        portal. Developers hold complete veto power, checkpoint rollbacks,
                        and parameter boundaries before files are pushed to production
                        branches.
                      </p>
                    </div>

                    <div className="mt-6 overflow-hidden rounded-lg border border-[#ffffff10] bg-[#0a0d15] font-mono text-[11.5px]">
                      <div className="flex items-center justify-between border-b border-[#ffffff0d] px-3.5 py-2 text-[10.5px] text-[#748194]">
                        <span>agent/feat-approval-gate · diff</span>
                        <span className="text-[#56e5a9]">AST Spec Passed</span>
                      </div>
                      <div className="divide-y divide-[#ffffff06] py-1">
                        {DIFF_PREVIEW.map((line) => (
                          <div
                            key={line.no}
                            className={`flex items-center gap-3 px-3.5 py-1.5 ${line.type === 'add'
                              ? 'bg-[#03ba03]/10 text-[#56e5a9]'
                              : 'bg-[#ec1414]/10 text-[#ec8f8f]'
                              }`}
                          >
                            <span className="w-5 select-none text-right text-[#59687a]">
                              {line.no}
                            </span>
                            <code className="overflow-x-auto whitespace-pre">{line.code}</code>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </ScrollReveal>

                <ScrollReveal direction="right" delay={0.08} className="lg:col-span-5">
                  <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-xl border border-[#ffffff10] bg-[#121821] p-6 sm:p-7">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-10 -bottom-10 h-44 w-44 rounded-full bg-[#12dce5]/12 blur-3xl"
                    />
                    <div className="relative">
                      <span className="mb-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#12dce5]/25 bg-[#12dce5]/10 text-[#12dce5]">
                        <TrendingUp className="h-4 w-4" />
                      </span>
                      <h3 className="mkt-h3 text-xl">Zero Context Switching</h3>
                      <p className="mt-2.5 text-[13.5px] leading-relaxed text-[#a9b7c4]">
                        No more jumping across confusing email
                        chains, design tools, chat threads, and
                        complicated servers. Your designs, interactive
                        previews, and feedback stay in one clear
                        home.
                      </p>
                    </div>

                    <div className="relative mt-8 grid grid-cols-2 gap-3">
                      <div className="rounded-lg border border-[#ffffff10] bg-[#0a0d15] p-4 text-center">
                        <p className="mkt-num text-2xl text-[#12dce5]">0</p>
                        <p className="mkt-mono mt-1 text-[11px] text-[#748194]">Lost Details</p>
                      </div>
                      <div className="rounded-lg border border-[#ffffff10] bg-[#0a0d15] p-4 text-center">
                        <p className="mkt-num text-2xl text-[#56e5a9]">100%</p>
                        <p className="mkt-mono mt-1 text-[11px] text-[#748194]">Visual Clarity</p>
                      </div>
                    </div>
                  </div>
                </ScrollReveal>
              </div>

              {/* Row 2: 4 + 8 */}
              <div className="grid gap-5 lg:grid-cols-12">
                <ScrollReveal direction="left" className="lg:col-span-4">
                  <div className="flex h-full flex-col justify-between rounded-xl border border-[#ffffff10] bg-[#121821] p-6 sm:p-7">
                    <div>
                      <span className="mb-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#8a38f5]/30 bg-[#8a38f5]/10 text-[#c795e8]">
                        <Users className="h-4 w-4" />
                      </span>
                      <h3 className="mkt-h3 text-xl">Real-Time Teamwork</h3>
                      <p className="mt-2.5 text-[13.5px] leading-relaxed text-[#a9b7c4]">
                        Pair program in real-time. Share active agent
                        reasoning runs, collaborate on code diffs, drop
                        line comments, and share ephemeral test
                        sandboxes with a single URL.
                      </p>
                    </div>
                    <div className="mt-6 flex items-center justify-between rounded-lg border border-[#ffffff0e] bg-[#0a0d15] px-3.5 py-2.5">
                      <div className="flex -space-x-2">
                        <span className="mkt-mono flex h-7 w-7 items-center justify-center rounded-full border border-[#0a0d15] bg-[#12dce5] text-[10px] font-bold text-[#0a0d15]">
                          A
                        </span>
                        <span className="mkt-mono flex h-7 w-7 items-center justify-center rounded-full border border-[#0a0d15] bg-[#8a38f5] text-[10px] font-bold text-white">
                          M
                        </span>
                        <span className="mkt-mono flex h-7 w-7 items-center justify-center rounded-full border border-[#0a0d15] bg-[#03ba03] text-[10px] font-bold text-[#0a0d15]">
                          K
                        </span>
                      </div>
                      <span className="mkt-mono text-[11px] text-[#a9b7c4]">Live in project</span>
                    </div>
                  </div>
                </ScrollReveal>

                <ScrollReveal direction="right" delay={0.08} className="lg:col-span-8">
                  <div className="flex h-full flex-col justify-between rounded-xl border border-[#ffffff10] bg-[#121821] p-6 sm:p-7">
                    <div>
                      <p className="mkt-eyebrow mb-3 inline-flex items-center gap-2 rounded-full border border-[#03ba03]/25 bg-[#03ba03]/10 px-3 py-1 text-[#56e5a9]">
                        <span className="text-[#03ba03]">●</span> production hardened
                      </p>
                      <h3 className="mkt-h3 text-xl">Rock-Solid Reliability Built In</h3>
                      <p className="mt-2.5 max-w-[560px] text-[13.5px] leading-relaxed text-[#a9b7c4]">
                        Connect natively to your target hosting environment. Automated GitHub PR generation with rich structural diagrams, changelogs, unit test assertions, and zero-drift deployments.
                      </p>
                    </div>

                    <div className="mt-6 grid gap-3 sm:grid-cols-3">
                      {RELIABILITY_PILLS.map((item) => {
                        const Icon = item.icon;
                        return (
                          <div
                            key={item.label}
                            className="flex items-center gap-2.5 rounded-lg border border-[#ffffff0e] bg-[#0a0d15] p-3.5"
                          >
                            <Icon className={`h-4 w-4 shrink-0 ${item.tone}`} />
                            <span className="text-xs font-medium text-[#dee2f6]">{item.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </ScrollReveal>
              </div>
            </div>
          </section>

          {/* ── 4-Column Tailored Solutions ──────────────────── */}
          <section className="border-y border-[#ffffff0f] bg-[#121821]/55 py-24">
            <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
              <SectionHeader
                eyebrow="built for every stage"
                title="Tailored Solution for High-Velocity Teams"
                subtitle="Whether you ship solo or coordinate across distributed engineering squads, BuildrsHQ adapts to your workflow."
              />

              <StaggerChildren
                className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4"
                stagger={0.08}
              >
                {SOLUTIONS.map((sol) => {
                  const Icon = sol.icon;
                  return (
                    <StaggerItem key={sol.title} className="h-full">
                      <div className="flex h-full flex-col rounded-xl border border-[#ffffff10] bg-[#0f131c] p-6 transition-colors hover:border-[#12dce5]/35">
                        <div className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 text-[#12dce5]" />
                          <h3 className="mkt-h3">{sol.title}</h3>
                        </div>
                        <p className="mt-3 text-[13px] leading-relaxed text-[#a9b7c4]">
                          {sol.desc}
                        </p>
                        <ul className="mt-5 flex-1 space-y-2 border-t border-[#ffffff0d] pt-4 text-xs text-[#c7d2dd]">
                          {sol.bullets.map((b) => (
                            <li key={b} className="flex items-start gap-2">
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#56e5a9]" />
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                        <Link
                          href={sol.href}
                          className={`mkt-mono mt-5 inline-flex items-center gap-1.5 text-xs transition hover:opacity-80 ${sol.ctaTone}`}
                        >
                          {sol.cta} <span>→</span>
                        </Link>
                      </div>
                    </StaggerItem>
                  );
                })}
              </StaggerChildren>
            </div>
          </section>

          {/* ── 6-Card Pricing Grid ──────────────────────────── */}
          <section className="mx-auto max-w-[1200px] px-5 py-24 sm:px-8">
            <SectionHeader
              eyebrow="simple pricing"
              title="Choose the Plan that Fits your Ambition"
              subtitle="Start free with local models and WebContainers, or scale up with pooled AI credits and dedicated cloud compute."
            />

            <StaggerChildren
              className="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-3"
              stagger={0.06}
            >
              {PRICING_TIERS.map((tier) => (
                <StaggerItem key={tier.name} className="h-full">
                  <div
                    className={`relative flex h-full flex-col rounded-xl border p-6 transition-colors ${tier.featured
                      ? 'border-[#12dce5]/60 bg-[#121821] shadow-[0_0_40px_rgba(18,220,229,0.08)]'
                      : 'border-[#ffffff10] bg-[#121821] hover:border-[#ffffff26]'
                      }`}
                  >
                    {tier.badge && (
                      <span className="mkt-mono absolute -top-2.5 right-5 rounded-full bg-[#12dce5] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#0a0d15]">
                        {tier.badge}
                      </span>
                    )}

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="mkt-h3">{tier.name}</h3>
                        <span className={`mkt-mono text-[10px] tracking-wider ${tier.tagTone}`}>
                          {tier.tag}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-[#748194]">{tier.blurb}</p>
                      <div className="mt-5 flex items-baseline gap-1">
                        <span className="mkt-num text-3xl text-white">{tier.price}</span>
                        {tier.period && (
                          <span className="mkt-mono text-xs text-[#748194]">{tier.period}</span>
                        )}
                      </div>
                    </div>

                    <ul className="mt-6 flex-1 space-y-2.5 border-t border-[#ffffff0d] pt-5 text-[13px] text-[#a9b7c4]">
                      {tier.bullets.map((b) => (
                        <li key={b} className="flex items-start gap-2">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#56e5a9]" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>

                    <Link
                      href={tier.href}
                      className={`mt-6 inline-flex w-full items-center justify-center rounded-full px-4 py-2.5 text-xs font-semibold transition ${tier.featured
                        ? 'bg-[#12dce5] text-[#0a0d15] hover:bg-[#68f7ff]'
                        : 'border border-[#ffffff1a] bg-[#0a0d15] text-white hover:border-[#12dce5]/50 hover:bg-[#161d29]'
                        }`}
                    >
                      {tier.cta}
                    </Link>
                  </div>
                </StaggerItem>
              ))}
            </StaggerChildren>

            <ScrollReveal delay={0.15}>
              <div className="mt-8 text-center">
                <Link
                  href="/pricing"
                  className="mkt-mono inline-flex items-center gap-1.5 text-xs text-[#a9b7c4] transition hover:text-[#12dce5]"
                >
                  Compare all 6 tiers &amp; compute limits <span>→</span>
                </Link>
              </div>
            </ScrollReveal>
          </section>

          {/* ── 2-Column Testimonials ────────────────────────── */}
          <section className="border-y border-[#ffffff0f] bg-[#121821]/55 py-24">
            <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
              <SectionHeader
                eyebrow="testimonials"
                title="What our Users Say"
                subtitle="Feedback from users building, collaborating, and shipping with us"
              />

              <StaggerChildren className="mt-14 grid gap-6 md:grid-cols-2" stagger={0.1}>
                {TESTIMONIALS.map((t) => (
                  <StaggerItem key={t.name} className="h-full">
                    <div className="flex h-full flex-col justify-between rounded-xl border border-[#ffffff10] bg-[#0f131c] p-7">
                      <p className="text-[14.5px] leading-relaxed text-[#c7d2dd]">{t.quote}</p>
                      <div className="mt-6 flex items-center gap-3 border-t border-[#ffffff0d] pt-5">
                        <Image
                          src={t.avatar}
                          alt={t.name}
                          width={36}
                          height={36}
                          className="h-9 w-9 shrink-0 rounded-lg border border-[#ffffff18] object-cover"
                        />
                        <div>
                          <p className="text-sm font-medium text-white">{t.name}</p>
                          <p className="mkt-mono text-[11px] text-[#748194]">{t.role}</p>
                        </div>
                      </div>
                    </div>
                  </StaggerItem>
                ))}
              </StaggerChildren>
            </div>
          </section>

          {/* ── Final CTA ────────────────────────────────────── */}
          <section className="relative overflow-hidden bg-[#0d121a] py-28 text-center">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-1/2 h-44 w-[520px] -translate-x-1/2 rounded-full bg-[#12dce5]/15 blur-3xl"
            />
            <div className="mkt-hero-bg" />

            <div className="relative mx-auto max-w-[1200px] px-5 text-center sm:px-8">
              <ScrollReveal>
                <p className="mkt-mono mb-6 inline-flex items-center gap-2 rounded-full border border-[#ffffff14] bg-[#0a0f18]/90 px-4 py-1.5 text-[10.5px] uppercase tracking-[0.12em] text-[#9aaeba] shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#12dce5] shadow-[0_0_8px_#12dce5]" />
                  ZERO SETUP REQUIRED - CLOUD MANAGED RUNNERS
                </p>
              </ScrollReveal>
              <ScrollReveal delay={0.1}>
                <h2 className="text-5xl font-bold mx-auto max-w-[920px] text-center">
                  Stop context switching.
                  <br />
                  <span className="bg-gradient-to-r from-[#60a5fa] via-[#12dce5] to-[#4ade80] bg-clip-text text-transparent">
                    Start shipping software at lightspeed.
                  </span>
                </h2>
              </ScrollReveal>
              <ScrollReveal delay={0.2}>
                <p className="mkt-sub mx-auto mt-5 max-w-[540px] text-[15px] text-[#9aaeba]">
                  Connect your GitHub repository and design workspace in 60 seconds. Experience the
                  only platform that orchestrates the entire development lifecycle in one pane.
                </p>
              </ScrollReveal>
              <ScrollReveal delay={0.3}>
                <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
                  <MagneticButton strength={0.15}>
                    <Link
                      href="/signup"
                      className="mkt-btn mkt-btn-primary !px-7 !py-3 !text-[14px] font-semibold shadow-[0_0_28px_rgba(18,220,229,0.35)]"
                    >
                      Get Started Free
                    </Link>
                  </MagneticButton>
                  <Link
                    href="/demo"
                    className="inline-flex items-center justify-center rounded-lg border border-[#12dce5]/30 bg-[#0b131e] px-7 py-3 text-[14px] font-semibold text-white transition hover:border-[#12dce5]/60 hover:bg-[#111c2b]"
                  >
                    Talk to Solution Agent
                  </Link>
                </div>
              </ScrollReveal>
            </div>
          </section>
        </div>
      </SiteShell>
    </>
  );
}
