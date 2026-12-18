export const BLOG_POSTS = [
  {
    slug: 'introducing-ai-pair-programming',
    date: '2026-02-08',
    tag: 'feature',
    readTime: '5 min read',
    author: 'Buildrs Engineering',
    title: 'Introducing AI pair programming',
    desc: 'An assistant that has read your repo — refactors, explains, and writes tests against real project context, not a paste-in tab.',
    terminalLines: [
      { prompt: '$', text: 'buildrs ai pair --explain', muted: true },
      { arrow: '▸', text: 'indexing codebase · 1,284 files' },
      { arrow: '▸', text: 'reading src/components/dashboard.tsx' },
      { ok: '✓', text: 'refactor applied — 42 lines removed' },
    ],
    sections: [
      {
        heading: 'Why paste-in chat breaks down past day one',
        paragraphs: [
          'Most AI coding workflows still look like a browser tab next to your editor: copy a function, paste an error trace, get back code that guesses your imports, and manually stitch it back into three files.',
          'The moment a codebase has real conventions—shared auth middleware, custom hooks, route validators, or Mongoose schemas—context-free suggestions create more cleanup work than they save.',
        ],
      },
      {
        heading: 'Repo-aware context with human-in-the-loop gates',
        paragraphs: [
          'Inside BuildrsHQ, the AI pair programmer reads your project graph directly from your workspace: package manifests, route handlers, components, and written specs.',
          'Instead of silently overwriting files, every multi-file change lands as a structured diff behind an explicit approval gate. You inspect the exact lines, run auto-validation checks, or request a targeted tweak before anything touches your branch.',
        ],
        bullets: [
          'Reads live workspace files, specs, and recent diff history before proposing edits',
          'Runs lint, typecheck, and targeted test checks automatically on proposed patches',
          'Never merges to your main branch or redeploys without your explicit approval',
        ],
      },
      {
        heading: 'From spec to shipped code in one loop',
        paragraphs: [
          'Pair programming works best when the agent knows what "done" looks like. Pairing a written Buildrs spec with AI execution means the assistant implements against your acceptance criteria, explains trade-offs inline, and hands you a clean, reviewable diff.',
        ],
      },
    ],
  },
  {
    slug: '10-tips-for-better-code-reviews',
    date: '2026-02-05',
    tag: 'practice',
    readTime: '6 min read',
    author: 'Buildrs Engineering',
    title: '10 tips for better code reviews',
    desc: 'Practical reviewing habits for teams that ship on a cadence — and why live review beats async-at-a-distance.',
    terminalLines: [
      { prompt: '$', text: 'buildrs review --diff HEAD~1', muted: true },
      { arrow: '▸', text: '3 files changed · +68 / -41 lines' },
      { arrow: '▸', text: 'checking edge cases & error paths' },
      { ok: '✓', text: 'approved · zero blocking comments' },
    ],
    sections: [
      {
        heading: 'Keep diffs small enough to hold in one sitting',
        paragraphs: [
          'A 1,200-line pull request does not get a thorough review—it gets a rubber stamp after 20 minutes of fatigue. Aim for focused, single-purpose changes that can be understood in under ten minutes.',
        ],
        bullets: [
          '1. Split refactors from behavior changes so intent is obvious',
          '2. Lead with a two-line summary of the "why", not a list of file names',
          '3. Automate formatting, linting, and typechecks so humans review logic, not semicolons',
          '4. Check failure paths, null states, and permission boundaries first',
          '5. Label nitpicks clearly ("nit:") so authors know what actually blocks merge',
        ],
      },
      {
        heading: 'Why live review beats endless async threads',
        paragraphs: [
          'When a review hits three back-and-forth comments on the same architectural question, five minutes in a shared debug room or live session resolves what two days of PR comments will not.',
        ],
        bullets: [
          '6. Hop into a live co-debugging session whenever a thread passes 3 replies',
          '7. Review tests alongside implementation to verify edge cases are actually covered',
          '8. Ask questions instead of issuing commands ("What happens if X is empty?")',
          '9. Acknowledge clean abstractions—good feedback reinforces habits you want repeated',
          '10. Re-verify after the final tweak before clicking Approve & Merge',
        ],
      },
    ],
  },
  {
    slug: 'building-with-microservices-sanely',
    date: '2026-02-01',
    tag: 'architecture',
    readTime: '6 min read',
    author: 'Buildrs Engineering',
    title: 'Building with microservices, sanely',
    desc: 'A field guide to designing and deploying microservices without trading your team’s sanity for scale.',
    terminalLines: [
      { prompt: '$', text: 'buildrs deploy --service billing-worker', muted: true },
      { arrow: '▸', text: 'validating healthcheck /healthz' },
      { arrow: '▸', text: 'injecting scoped env & secrets' },
      { ok: '✓', text: 'live on v4 · 1-click rollback armed' },
    ],
    sections: [
      {
        heading: 'Start modular before you split processes',
        paragraphs: [
          'Most early-stage teams reach for microservices to solve an organizational problem they do not have yet, and end up inheriting distributed tracing, network retries, and schema drift overnight.',
          'Keep clear module boundaries in a single deployable until a specific workload genuinely needs independent scaling, isolation, or runtime resources—like container builds, background job runners, or realtime WebSocket relays.',
        ],
      },
      {
        heading: 'Contracts, observability, and clean rollbacks',
        paragraphs: [
          'Whenever you do split a service out, treat the boundary like a public API and automate the operational safety net from day one.',
        ],
        bullets: [
          'Version internal payloads and keep backward-compatible readers during deploys',
          'Correlate every request and background job with a single trace or run ID',
          'Keep immutable release history so rolling back a bad service deploy takes one click',
          'Separate fast synchronous HTTP handlers from queued build/deploy workers',
        ],
      },
    ],
  },
  {
    slug: 'why-we-chose-yjs-crdt-over-ot',
    date: '2026-01-24',
    tag: 'product',
    readTime: '5 min read',
    author: 'Buildrs Engineering',
    title: 'Why we chose Yjs CRDT over OT',
    desc: 'The conflict-free editing decisions behind live co-editing, and what it means when your team is in the same file.',
    terminalLines: [
      { prompt: '$', text: 'buildrs sync --room spec-402', muted: true },
      { arrow: '▸', text: '2 peers connected · Y.Doc state synced' },
      { arrow: '▸', text: 'merging concurrent cursor edits (0.4ms)' },
      { ok: '✓', text: 'converged — zero lock contention' },
    ],
    sections: [
      {
        heading: 'The hidden tax of Operational Transformation',
        paragraphs: [
          'Operational Transformation (OT) powered the first generation of collaborative editors, but it requires a central authority to order and transform every character index in flight. One subtle edge case in index shifting under packet loss can silently desynchronize clients.',
        ],
      },
      {
        heading: 'Why Yjs fit BuildrsHQ',
        paragraphs: [
          'Yjs gives us a compact binary CRDT that converges deterministically regardless of message arrival order. Peers can drop offline on spotty connections, keep editing specs or code buffers locally, and merge cleanly the instant they reconnect.',
        ],
        bullets: [
          'Zero central lock server required to resolve concurrent edits',
          'First-class awareness protocol for live cursors, selections, and presence',
          'Bindings for Monaco and rich spec editors out of the box',
          'Tiny delta updates over WebSockets without re-sending entire files',
        ],
      },
    ],
  },
  {
    slug: 'the-sandbox-terminal-explained',
    date: '2026-01-18',
    tag: 'ops',
    readTime: '4 min read',
    author: 'Buildrs Engineering',
    title: 'The sandbox terminal, explained',
    desc: 'How gated in-browser execution keeps experiments safe without sending your team off-platform.',
    terminalLines: [
      { prompt: '$', text: 'npm test -- --runInBand', muted: true },
      { arrow: '▸', text: 'isolated workspace container ready' },
      { arrow: '▸', text: 'env scoped · network policy enforced' },
      { ok: '✓', text: '42 passed, 0 failed in 1.8s' },
    ],
    sections: [
      {
        heading: 'Running untrusted or experimental code safely',
        paragraphs: [
          'An AI-native workspace is only half useful if you have to leave the browser every time you want to install a package, run tests, or verify a build.',
          'Our sandboxed terminal runs inside an isolated per-workspace environment with strict filesystem boundaries, scoped environment variables, and resource caps—so a runaway script or bad dependency cannot affect host infrastructure or other workspaces.',
        ],
      },
      {
        heading: 'Built for both humans and validation pipelines',
        paragraphs: [
          'The same execution guardrails that power your interactive terminal also run automated lint, typecheck, and test validation before an AI agent patch is cleared for merge.',
        ],
        bullets: [
          'Scoped workspace filesystem with clean temporary build caches',
          'Real-time log streaming directly into the editor and deploy drawer',
          'Consistent environment variables injected at build and runtime',
        ],
      },
    ],
  },
  {
    slug: 'shipping-to-54-countries-from-day-one',
    date: '2026-01-09',
    tag: 'company',
    readTime: '5 min read',
    author: 'Buildrs Engineering',
    title: 'Shipping to 54 countries from day one',
    desc: 'Paystack and Flutterwave — how localized payment rails shaped how Buildrs bills.',
    terminalLines: [
      { prompt: '$', text: 'buildrs billing --verify-rails', muted: true },
      { arrow: '▸', text: 'providers: paystack, flutterwave, stripe' },
      { arrow: '▸', text: 'currencies: NGN, USD, KES, GHS, ZAR' },
      { ok: '✓', text: 'webhook signature verified · plan active' },
    ],
    sections: [
      {
        heading: 'Global talent should not be blocked at checkout',
        paragraphs: [
          'Too many developer tools assume every builder holds a US dollar card with zero cross-border limits. In practice, thousands of engineers across Nigeria, Kenya, Ghana, South Africa, and across the continent hit declined transactions before they ever write their first line of code.',
        ],
      },
      {
        heading: 'Designing billing around real payment rails',
        paragraphs: [
          'From day one, we integrated Paystack and Flutterwave alongside international card rails so builders can subscribe in local currencies, renew cleanly, and manage team seats without workarounds.',
        ],
        bullets: [
          'Multi-provider webhook verification and idempotent subscription state updates',
          'Transparent monthly AI credit pools and deploy limits tied directly to plan tiers',
          'Clear upgrade, downgrade, and grace-period handling that respects active work',
        ],
      },
    ],
  },
];

export function getBlogPostBySlug(slug) {
  return BLOG_POSTS.find((post) => post.slug === slug) || null;
}
