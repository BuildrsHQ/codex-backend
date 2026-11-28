import Head from 'next/head';
import Link from 'next/link';
import { useState } from 'react';
import SiteShell from '../components/SiteShell';
import {
  ScrollReveal,
  StaggerChildren,
  StaggerItem,
  ParticleField,
  MouseGlow,
  MagneticButton,
} from '../components/AnimationKit';

const TIER_BADGE = {
  // developer: 'Free',
  // pro: 'Popular',
  pro_plus: 'Most Popular',
  // team_standard: 'Team',
  // team_premium: 'Enterprise',
  // enterprise: 'Custom',
};

const TIER_BADGE_COLORS = {
  // developer: '',
  // pro: 'bg-[#12dce5] text-[#0f131c]',
  pro_plus: 'bg-[#12dce5] text-[#0f131c]',
  // team_standard: 'bg-[#03ba03]',
  // team_premium: 'bg-[#e5b84a] text-[#0f131c]',
  // enterprise: 'bg-[#ec1414]',
};

const PLANS = [
  {
    name: 'Developer',
    tierKey: 'developer',
    price: 0,
    monthlyNote: '/month',
    yearly: 0,
    blurb: 'Open-source contributors, students, evaluation.',
    cta: 'Start Free',
    href: '/signup',
    features: [
      ['Credits: Local models only (Ollama, LM Studio)', true],
      ['Sandbox: Unlimited WebContainers, no cloud compute', true],
      ['Agent Jobs: 1 local job, 5-min timeout', true],
      ['Debug Rooms', 'Viewer Only'],
      ['Spec engine (.spec.md)', 'Read-Only'],
      ['Deploys: 1 subdomain, sleeps after 15m', true],
      ['AI credit pool', '$0 — cloud disabled'],
      ['WebRTC co-debugging', 'Disabled'],
    ],
  },
  {
    name: 'Pro',
    tierKey: 'pro',
    price: 20,
    yearlyPrice: 16,
    monthlyNote: '/month',
    yearly: 192,
    featured: false,
    blurb: 'Solo professional developers coding daily',
    cta: 'Upgrade to Pro',
    href: '/signup',
    features: [
      ['Everything in Developer', true],
      ['Credits: Unlimited Auto Mode', true],
      ['Sandbox: +10 hrs/mo cloud microVM', true],
      ['Agent Jobs: 1 cloud job, 15-min timeout', true],
      ['Debug rooms: 1 host room, 2 peers, voice', true],
      ['Full SDD engine, AST checks', true],
      ['Deploys: 3 subdomains with SSL', true],
      ['Local Privacy Mode', true],
      ['24-hour priority support', true],
    ],
  },
  {
    name: 'Pro+',
    tierKey: 'pro_plus',
    price: 60,
    yearlyPrice: 48,
    monthlyNote: '/month',
    yearly: 576,
    featured: true,
    blurb: 'Power users running continuous agents, large refactors',
    cta: 'Upgrade to Pro+',
    href: '/signup',
    badge: TIER_BADGE.pro_plus,
    badgeColor: TIER_BADGE_COLORS.pro_plus,
    features: [
      ['Everything in Pro', true],
      ['Credits: $70/mo pool (3.5x Pro)', true],
      ['Sandbox: +50 hrs/mo, priority queue', true],
      ['Agent Jobs: 3 parallel jobs, 30-min timeout', true],
      ['Debug rooms: 3 host rooms, 4 peers, voice', true],
      ['Real-time AST drift detection', true],
      ['Deploys: 10 subdomains, 30-day log retention', true],
      ['Monaco gutter markers', true],
    ],
  },
  {
    name: 'Team Standard',
    tierKey: 'team_standard',
    price: 40,
    yearlyPrice: 32,
    monthlyNote: '/user/month',
    yearly: 384,
    blurb: 'Engineering teams of 2–15 seats',
    cta: 'Start a Team',
    href: '/contact',
    features: [
      ['Everything in Pro+', true],
      ['Credits: $40/seat pooled org-wide', true],
      ['Sandbox: +25 hrs/seat/mo pooled', true],
      ['Agent Jobs: 2 jobs/seat, shared Kanban + HITL', true],
      ['Debug rooms: Unlimited, 4 peers/room', true],
      ['Shared org.spec library', true],
      ['RBAC · Org-wide Privacy Mode', true],
      ['Centralized billing (Paystack, Flutterwave, Stripe)', true],
      ['Seat management & spending controls', true],
      ['20 active deployments', true],
    ],
  },
  {
    name: 'Team Premium',
    tierKey: 'team_premium',
    price: 120,
    yearlyPrice: 96,
    monthlyNote: '/user/month',
    yearly: 1152,
    blurb: 'High-throughput orgs with heavy agent workflows',
    cta: 'Go Premium',
    href: '/contact',
    features: [
      ['Everything in Team Standard', true],
      ['Credits: $200/seat pooled (5x Standard)', true],
      ['Sandbox: +120 hrs/seat, pre-warmed, zero cold-boot', true],
      ['Agent Jobs: 5 jobs/seat, priority dispatch, 60-min timeout', true],
      ['Debug rooms: 8 peers, session recording', true],
      ['Specs: Multi-repo / monorepo AST drift', true],
      ['Priority queue dispatch', true],
      ['Automated variable redaction', true],
    ],
  },
  {
    name: 'Enterprise',
    tierKey: 'enterprise',
    price: 'Custom',
    monthlyNote: '–',
    yearly: '–',
    blurb: 'Large regulated organizations needing custom security & SLAs',
    cta: 'Talk to Sales',
    href: '/contact',
    features: [
      ['Everything in Team Premium', true],
      ['Compute: Air-gapped microVM clusters or self-hosted VPC', true],
      ['Models: Custom fine-tuned or private Bedrock/Azure endpoints', true],
      ['Security: SCIM provisioning, isolated vector DB', true],
      ['SAML / OIDC Single Sign-On', true],
      ['Centralized audit logging', true],
      ['99.9% uptime SLA', true],
      ['Dedicated account manager', true],
      ['Custom BAA / security agreements', true],
      ['Support: Dedicated account manager, 99.9% SLA', true],
    ],
  },
];

const COMPARE = [
  ['Monthly AI Credit Pool', '$0 (BYOM Only)', '$20/month', '$70/month', '$40/seat', '$200/seat', 'Custom'],
  ['Cloud MicroVM Compute', 'Disabled', '10 hrs/mo', '50 hrs/mo', '25 hrs/seat', '120 hrs/seat', 'Custom'],
  ['Concurrent Agent Jobs', 'Local Only', '1 active', '3 parallel', '2/seat', '5/seat', 'Dedicated Queue'],
  ['Task Timeout', '5 minutes', '15 minutes', '30 minutes', '30 minutes', '60 minutes', 'No Limit'],
  ['Debug Rooms', 'Viewer Only', '1 room (2 peers)', '3 rooms (4 peers)', 'Unlimited (4)', 'Unlimited (8)', 'Custom'],
  ['Spec Engine', 'Read-Only', 'Full SDD', 'Real-Time Drift', 'Team Library', 'Cross-Repo', 'Custom'],
  ['Active Deployments', '1 (sleeps 15m)', '3', '10', '20', 'Unlimited', 'Dedicated Edge'],
  ['WebRTC Voice', 'Disabled', 'Included', 'Included', 'Included', 'Included', 'Included'],
  ['SSO / Audit Logs', '–', '–', '–', '–', '–', 'SAML + SCIM'],
  ['Local Models (BYOM)', 'Unlimited', 'Unlimited', 'Unlimited', 'Unlimited', 'Unlimited', 'Unlimited'],
  ['In-Browser WebContainers', 'Unlimited', 'Unlimited', 'Unlimited', 'Unlimited', 'Unlimited', 'Unlimited'],
];

const FAQ = [
  ['What happens when I run out of AI credits?', 'Paid accounts automatically drop back to Unlimited Auto Mode or local BYOM. You can enable Pay-As-You-Go overages at exact API cost, or upgrade to a higher tier.'],
  ['How does team pooled credit work?', 'On Team plans, seat credits pool into a single organization balance. If one engineer burns through their allocation, others can still use the shared pool.'],
  ['Which payment methods work?', 'Buildrs bills through Stripe, Paystack, and Flutterwave. Teams in African markets (NGN, GHS, KES, ZAR) are routed to Paystack or Flutterwave automatically.'],
  ['Can I switch tiers anytime?', 'Yes. Upgrade or downgrade from Billing in your settings. Changes take effect at the start of your next billing cycle.'],
  ['Do I need a credit card for the Developer tier?', 'No. The Developer workspace is free forever with no card on file. You only add one when upgrading.'],
  ['What is Local Privacy Mode?', 'When enabled, all AI prompts and embeddings are processed locally via Ollama or LM Studio. No data leaves your machine, ever.'],
];

export default function Pricing() {
  const [yearly, setYearly] = useState(true);

  const getPrice = (plan) => {
    if (plan.price === 'Custom') return 'Custom';
    if (yearly && plan.yearlyPrice) {
      return `$${Math.round(plan.yearlyPrice)}`;
    }
    return plan.price === 0 ? '$0' : `$${plan.price}`;
  };

  const getMonthlyNote = (plan) => {
    if (plan.price === 'Custom') return '–';
    if (plan.tierKey === 'team_standard' || plan.tierKey === 'team_premium') return '/user/month';
    return '/month';
  };

  return (
    <>
      <Head>
        <title>Pricing — BuildrsHQ</title>
        <meta
          name="description"
          content="6 tiers from free Developer to Enterprise. AI credit pools, cloud compute, concurrent agent jobs, debug rooms, and spec engine — all priced for your workflow."
        />
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <SiteShell>
        <MouseGlow />
        <ParticleField count={15} />
        {/* Hero */}
        <section className="relative overflow-hidden pt-36 pb-14 sm:pt-44">
          <div className="mkt-hero-bg" />
          <div className="relative mx-auto max-w-[1200px] px-5 sm:px-8">
            <ScrollReveal>
              <p className="mkt-eyebrow mb-6">
                <span className="dot">●</span> buildrs · pricing
              </p>
            </ScrollReveal>
            <ScrollReveal delay={0.1}>
              <h1 className="mkt-h1">
                Six tiers, one
                <br />
                <span className="accent">workspace.</span>
              </h1>
            </ScrollReveal>
            <ScrollReveal delay={0.2}>
              <p className="mkt-sub mt-6 max-w-[520px]">
                From free solo builds to enterprise-grade AI orchestration. Pick the
                tier that matches your workflow, scale when you need to.
              </p>
            </ScrollReveal>

            <ScrollReveal delay={0.3}>
              <div className="mt-9 inline-flex items-center gap-1 rounded-lg border border-[#ffffff10] bg-[#121821] p-1">
                <button
                  type="button"
                  onClick={() => setYearly(false)}
                  className={`mkt-mono rounded-md px-4 py-2 text-xs tracking-wide transition ${!yearly ? 'bg-[#1d263b] text-white' : 'text-[#748194] hover:text-white'
                    }`}
                >
                  monthly
                </button>
                <button
                  type="button"
                  onClick={() => setYearly(true)}
                  className={`mkt-mono flex items-center gap-2 rounded-md px-4 py-2 text-xs tracking-wide transition ${yearly ? 'bg-[#1d263b] text-white' : 'text-[#748194] hover:text-white'
                    }`}
                >
                  yearly <span className="text-[#12dce5]">save ~20%</span>
                </button>
              </div>
            </ScrollReveal>
          </div>
        </section>

        {/* Plans */}
        <section className="mx-auto max-w-[1200px] px-5 pb-20 sm:px-8">
          <StaggerChildren className="grid gap-px overflow-hidden rounded-xl border border-[#ffffff10] bg-[#ffffff10] lg:grid-cols-3" stagger={0.12}>
            {PLANS.map((plan) => (
              <StaggerItem key={plan.name}>
                <div
                  className={`relative h-full bg-[#121821] p-8 ${plan.featured ? 'lg:-my-4 lg:rounded-lg lg:border lg:border-[#12dce580] lg:bg-[#121821]' : ''} ${plan.featured ? 'shadow-[0_0_60px_-20px_rgba(18,220,229,0.35)]' : ''
                    }`}
                >
                  {plan.featured && (
                    <span className={`mkt-pill live absolute right-6 top-6 ${plan.badgeColor}`}>
                      {plan.badge}
                    </span>
                  )}
                  {!plan.featured && (
                    <span className={`mkt-pill absolute right-6 top-6 ${plan.badgeColor}`}>
                      {plan.badge}
                    </span>
                  )}
                  <p className="mkt-mono text-[11px] uppercase tracking-widest text-[#748194]">
                    {plan.name}
                  </p>
                  <p className="mt-2.5 text-[13.5px] text-[#a9b7c4]">{plan.blurb}</p>

                  <div className="mt-7 flex items-end gap-2">
                    <span className="text-[44px] font-semibold leading-none tracking-tight text-white">
                      {getPrice(plan)}
                    </span>
                    <span className="mkt-mono pb-1 text-xs text-[#748194]">
                      {getMonthlyNote(plan)}
                    </span>
                  </div>
                  {yearly && plan.yearlyPrice && plan.price !== 'Custom' && (
                    <p className="mkt-mono mt-1.5 text-[11px] text-figma-text-faint">
                      or ${plan.yearlyPrice}/yr billed annually
                    </p>
                  )}
                  {plan.price === 'Custom' && (
                    <p className="mkt-mono mt-1.5 text-[11px] text-figma-text-faint">
                      Contact sales for a custom quote
                    </p>
                  )}

                  <Link
                    href={plan.href}
                    className={`mt-7 block rounded-lg py-3 text-center text-[14px] font-medium transition ${plan.featured
                        ? 'mkt-btn-primary !border-0'
                        : 'border border-[#ffffff1a] text-white hover:border-[#12dce580] hover:bg-white/5'
                      }`}
                  >
                    {plan.cta}
                  </Link>

                  <ul className="mt-8 space-y-3">
                    {plan.features.map(([label, on]) => (
                      <li key={label} className="flex items-start gap-3 text-[13px]">
                        <span
                          className={`mkt-mono mt-0.5 flex h-4 w-4 items-center justify-center text-[10px] ${typeof on === 'boolean' ? (on ? 'text-[#12dce5]' : 'text-[#3a3d46]') : 'text-figma-text-faint'
                            }`}
                        >
                          {typeof on === 'boolean' ? (on ? '✓' : '·') : on}
                        </span>
                        <span className={typeof on === 'boolean' ? (on ? 'text-[#a9b7c4]' : 'text-figma-text-faint') : 'text-[#a9b7c4]'}>{label}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </StaggerItem>
            ))}
          </StaggerChildren>

          <p className="mkt-mono mt-6 text-center text-[11px] text-figma-text-faint">
            all prices in USD · billed via Stripe · Paystack · Flutterwave (Partial; multi-rail coverage per region) · enterprise has custom terms
          </p>
        </section>

        {/* Feature Comparison */}
        <section className="border-t border-[#ffffff0f]">
          <div className="mx-auto max-w-[1100px] px-5 py-24 sm:px-8">
            <ScrollReveal>
              <p className="mkt-eyebrow mb-8">
                <span className="dot">●</span> feature comparison
              </p>
            </ScrollReveal>
            <ScrollReveal delay={0.1}>
              <div className="overflow-x-auto">
                <table className="mkt-table mkt-mono min-w-[640px] text-[13px]">
                  <thead>
                    <tr>
                      <th>Feature</th>
                      <th>Developer</th>
                      <th>Pro</th>
                      <th>Pro+</th>
                      <th>Team Standard</th>
                      <th>Team Premium</th>
                      <th>Enterprise</th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMPARE.map((row) => (
                      <tr key={row[0]}>
                        <td className="!text-[#ffffff]">{row[0]}</td>
                        <td>{row[1]}</td>
                        <td className={row[2] !== 'Disabled' && row[2] !== 'Local Only' && row[2] !== '–' ? '!text-[#12dce5]' : ''}>{row[2]}</td>
                        <td className={row[3] !== '–' && row[3] !== 'Disabled' ? '!text-[#8a38f5]' : ''}>{row[3]}</td>
                        <td className={row[4] !== '–' && row[4] !== 'Disabled' ? '!text-[#03ba03]' : ''}>{row[4]}</td>
                        <td className={row[5] !== '–' && row[5] !== 'Disabled' ? '!text-[#e5b84a]' : ''}>{row[5]}</td>
                        <td className="!text-figma-error-soft">{row[6]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </ScrollReveal>
          </div>
        </section>

        {/* Credit Pool Mechanics */}
        <section className="border-t border-[#ffffff0f]">
          <div className="mx-auto max-w-[800px] px-5 py-24 sm:px-8">
            <ScrollReveal>
              <p className="mkt-eyebrow mb-8">
                <span className="dot">●</span> how credits work
              </p>
            </ScrollReveal>
            <StaggerChildren className="space-y-4" stagger={0.1}>
              <StaggerItem>
                <div className="bg-[#121821] border border-[#ffffff0f] rounded-xl p-6">
                  <h3 className="text-[15px] font-semibold text-white mb-2">Auto Mode is free on all paid plans</h3>
                  <p className="text-[14px] text-[#9aaeba]">Fast, cost-effective models route automatically. No credits burned. Only frontier models like Claude 3.5 Sonnet or GPT-4o draw from your monthly pool at published API rates.</p>
                </div>
              </StaggerItem>
              <StaggerItem>
                <div className="bg-[#121821] border border-[#ffffff0f] rounded-xl p-6">
                  <h3 className="text-[15px] font-semibold text-white mb-2">What happens when credits run out</h3>
                  <p className="text-[14px] text-[#9aaeba]">Paid accounts automatically drop back to Unlimited Auto Mode or local BYOM. You can enable Pay-As-You-Go overages at exact model API cost with zero markup, or upgrade to a higher tier.</p>
                </div>
              </StaggerItem>
              <StaggerItem>
                <div className="bg-[#121821] border border-[#ffffff0f] rounded-xl p-6">
                  <h3 className="text-[15px] font-semibold text-white mb-2">Team credits are pooled</h3>
                  <p className="text-[14px] text-[#9aaeba]">On Team plans, seat credits combine into a single organization balance. If one engineer burns through their allocation, others can still use the shared pool.</p>
                </div>
              </StaggerItem>
              <StaggerItem>
                <div className="bg-[#121821] border border-[#ffffff0f] rounded-xl p-6">
                  <h3 className="text-[15px] font-semibold text-white mb-2">Credits reset monthly</h3>
                  <p className="text-[14px] text-[#9aaeba]">Unused credits do not roll over. Your pool resets at the beginning of each billing cycle. Cloud compute hours follow the same monthly reset pattern.</p>
                </div>
              </StaggerItem>
            </StaggerChildren>
          </div>
        </section>

        {/* FAQ */}
        <section className="mx-auto max-w-[820px] px-5 pb-24 sm:px-8">
          <ScrollReveal>
            <p className="mkt-eyebrow mb-8">
              <span className="dot">●</span> faq
            </p>
          </ScrollReveal>
          <StaggerChildren className="divide-y divide-[#ffffff0f] border-y border-[#ffffff0f]" stagger={0.06}>
            {FAQ.map(([q, a], i) => (
              <StaggerItem key={q}>
                <details className="group py-5" open={i === 0}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-[15px] font-medium text-white">
                    <span>{q}</span>
                    <span className="mkt-mono text-[#12dce5] transition-transform duration-200 group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-[620px] text-[14px] leading-relaxed text-[#a9b7c4]">{a}</p>
                </details>
              </StaggerItem>
            ))}
          </StaggerChildren>
        </section>

        {/* CTA */}
        <section className="relative overflow-hidden border-t border-[#ffffff0f]">
          <div className="mkt-hero-bg" />
          <div className="relative mx-auto max-w-[1200px] px-5 py-24 text-center sm:px-8">
            <ScrollReveal>
              <h2 className="text-5xl font-bold mx-auto max-w-[600px]">
                Start free. Upgrade when it matters.
              </h2>
            </ScrollReveal>
            <ScrollReveal delay={0.1}>
              <p className="mkt-sub mx-auto mt-5 max-w-[420px]">
                The Developer tier is free forever. Individuals start at $20/mo with AI credits
                and cloud compute included.
              </p>
            </ScrollReveal>
            <ScrollReveal delay={0.2}>
              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <MagneticButton strength={0.15}>
                  <Link href="/signup" className="mkt-btn mkt-btn-primary !px-7 !py-3 !text-[15px]">
                    Start building <span className="mkt-arrow">→</span>
                  </Link>
                </MagneticButton>
                <Link href="/features" className="mkt-btn !px-7 !py-3 !text-[15px]">
                  Compare features
                </Link>
              </div>
            </ScrollReveal>
          </div>
        </section>
      </SiteShell>
    </>
  );
}
