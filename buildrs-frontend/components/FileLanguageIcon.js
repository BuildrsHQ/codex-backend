import React, { useId } from 'react';

/**
 * Resolves a filename or language identifier into an icon key that matches
 * VS Code-style language and framework logos (differentiating JSX/TSX, Tailwind,
 * Next.js, Docker, Git, package.json, env, images, and programming languages).
 */
export function resolveFileIconKey(nameOrLang) {
  const raw = String(nameOrLang || '').trim().toLowerCase();
  if (!raw) return 'text';

  const base = raw.split('/').pop() || raw;

  // Special config / ecosystem filenames
  if (base === 'package.json' || base === 'package-lock.json' || base === '.npmrc') return 'npm';
  if (/^tailwind\.config\./.test(base)) return 'tailwind';
  if (/^next\.config\./.test(base)) return 'nextjs';
  if (/^tsconfig(\..+)?\.json$/.test(base)) return 'tsconfig';
  if (base === 'dockerfile' || base.startsWith('dockerfile.') || /^docker-compose\./.test(base) || base === '.dockerignore') {
    return 'docker';
  }
  if (/^\.git(ignore|attributes|modules|keep)$/.test(base)) return 'git';
  if (base === '.env' || base.startsWith('.env.')) return 'env';
  if (/^readme(\.|$)/.test(base)) return 'markdown';
  if (base === 'cargo.toml' || base === 'cargo.lock') return 'rust';
  if (base === 'go.mod' || base === 'go.sum') return 'go';
  if (base === 'gemfile' || base === 'rakefile') return 'ruby';
  if (/^\.(eslintrc|prettierrc|babelrc)/.test(base) || base === 'eslint.config.js' || base === 'eslint.config.mjs') {
    return 'json';
  }

  // Exact language names (used by Extensions -> Languages catalog)
  const directLangs = new Set([
    'javascript', 'typescript', 'react', 'python', 'html', 'css', 'scss',
    'json', 'markdown', 'yaml', 'shell', 'rust', 'go', 'java', 'cpp', 'c',
    'csharp', 'ruby', 'php', 'swift', 'kotlin', 'dart', 'elixir', 'lua', 'r',
    'haskell', 'scala', 'perl', 'groovy', 'powershell', 'sql', 'docker',
    'dockerfile', 'vue', 'svelte', 'graphql', 'xml', 'svg', 'image', 'text',
  ]);
  if (directLangs.has(base)) {
    return base === 'dockerfile' ? 'docker' : base;
  }

  const ext = base.includes('.') ? base.split('.').pop() : base;
  const extMap = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'react',
    ts: 'typescript',
    tsx: 'react_ts',
    py: 'python',
    pyw: 'python',
    ipynb: 'python',
    html: 'html',
    htm: 'html',
    css: 'css',
    scss: 'scss',
    sass: 'scss',
    less: 'css',
    json: 'json',
    jsonc: 'json',
    json5: 'json',
    md: 'markdown',
    mdx: 'markdown',
    yml: 'yaml',
    yaml: 'yaml',
    toml: 'yaml',
    sh: 'shell',
    bash: 'shell',
    zsh: 'shell',
    fish: 'shell',
    rs: 'rust',
    go: 'go',
    java: 'java',
    jar: 'java',
    cpp: 'cpp',
    cc: 'cpp',
    cxx: 'cpp',
    hpp: 'cpp',
    c: 'c',
    h: 'c',
    cs: 'csharp',
    rb: 'ruby',
    erb: 'ruby',
    php: 'php',
    swift: 'swift',
    kt: 'kotlin',
    kts: 'kotlin',
    dart: 'dart',
    ex: 'elixir',
    exs: 'elixir',
    lua: 'lua',
    r: 'r',
    hs: 'haskell',
    scala: 'scala',
    sc: 'scala',
    pl: 'perl',
    pm: 'perl',
    groovy: 'groovy',
    ps1: 'powershell',
    psm1: 'powershell',
    sql: 'sql',
    prisma: 'sql',
    vue: 'vue',
    svelte: 'svelte',
    graphql: 'graphql',
    gql: 'graphql',
    xml: 'xml',
    svg: 'svg',
    png: 'image',
    jpg: 'image',
    jpeg: 'image',
    webp: 'image',
    gif: 'image',
    ico: 'image',
    env: 'env',
    lock: 'npm',
  };

  return extMap[ext] || 'text';
}

export function FileLanguageIcon({ name, size = 'md', className = '' }) {
  const ktGradId = useId();
  const key = resolveFileIconKey(name);
  const sizeClass = size === 'sm' ? 'ed-file-glyph ed-file-glyph-sm' : 'ed-file-glyph';
  const cls = className ? `${sizeClass} ${className}` : sizeClass;

  switch (key) {
    case 'javascript':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          {/* Seti-style bold JS vector letterforms */}
          <path
            fill="#f7df1e"
            d="M10.4 5.2v9.5c0 2.6-1.4 4.1-4 4.1-1.4 0-2.7-.5-3.5-1.3l1.5-1.9c.5.6 1.1 1 1.9 1 .9 0 1.4-.5 1.4-1.8V5.2h2.7zm10.8 10.1c0-2.1-1.3-3.1-3.5-3.9l-.9-.3c-1.1-.4-1.6-.7-1.6-1.4 0-.6.5-1.1 1.4-1.1.9 0 1.6.4 2.1 1.1l1.8-1.5c-.9-1.2-2.1-1.8-3.9-1.8-2.4 0-4.1 1.4-4.1 3.4 0 2 1.2 3 3.3 3.7l.9.3c1.2.4 1.8.8 1.8 1.5 0 .7-.7 1.2-1.8 1.2-1.2 0-2-.5-2.7-1.4l-1.9 1.6c1 1.3 2.5 2.1 4.5 2.1 2.8 0 4.6-1.4 4.6-3.5z"
          />
        </svg>
      );

    case 'typescript':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          {/* Seti-style TS vector letterforms */}
          <path
            fill="#3178c6"
            d="M2.2 5.4h9.6v2.3H8.4v11.1H5.6V7.7H2.2V5.4zm19.4 9.9c0-2.1-1.3-3.1-3.6-3.9l-.9-.3c-1.1-.4-1.7-.7-1.7-1.4 0-.6.5-1.1 1.5-1.1.9 0 1.6.4 2.1 1.1l1.8-1.5c-.9-1.2-2.2-1.8-4-1.8-2.4 0-4.1 1.4-4.1 3.4 0 2 1.2 3 3.4 3.7l.9.3c1.2.4 1.8.8 1.8 1.5 0 .7-.7 1.2-1.8 1.2-1.2 0-2-.5-2.7-1.4l-1.9 1.6c1 1.3 2.5 2.1 4.5 2.1 2.8 0 4.7-1.4 4.7-3.5z"
          />
        </svg>
      );

    case 'tsconfig':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#3178c6"
            d="M2 5.5h8.6v2.1H7.5v10.2H5V7.6H2V5.5z"
          />
          <path
            fill="#60a5fa"
            d="M17.2 8.2l1 1.8 2-.4.4 2 1.8 1-.9 1.8.9 1.8-1.8 1-.4 2-2-.4-1 1.8-1.8-.9-1.8.9-1-1.8-2 .4-.4-2-1.8-1 .9-1.8-.9-1.8 1.8-1 .4-2 2 .4 1-1.8 1.8.9 1.8-.9zm-1.8 3.7a2.5 2.5 0 100 5 2.5 2.5 0 000-5z"
          />
        </svg>
      );

    case 'react':
    case 'react_ts': {
      const atomColor = key === 'react_ts' ? '#38bdf8' : '#61dafb';
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <circle cx="12" cy="12" r="2.1" fill={atomColor} />
          <g fill="none" stroke={atomColor} strokeWidth="1.5">
            <ellipse cx="12" cy="12" rx="9.5" ry="3.8" />
            <ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(60 12 12)" />
            <ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(120 12 12)" />
          </g>
        </svg>
      );
    }

    case 'python':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#3776ab"
            d="M11.9 2.5c-4.9 0-4.6 2.1-4.6 2.1v2.2h4.7v.7H5.4S2.5 7.2 2.5 11.9c0 4.8 2.6 4.6 2.6 4.6h1.5v-2.2s-.1-2.6 2.5-2.6h4.5s2.4 0 2.4-2.3V5.1s.4-2.6-4.1-2.6zm-2.4 1.5a.85.85 0 110 1.7.85.85 0 010-1.7z"
          />
          <path
            fill="#ffd43b"
            d="M12.1 21.5c4.9 0 4.6-2.1 4.6-2.1v-2.2H12v-.7h6.6s2.9.3 2.9-4.4c0-4.8-2.6-4.6-2.6-4.6h-1.5v2.2s.1 2.6-2.5 2.6h-4.5s-2.4 0-2.4 2.3v4.3s-.4 2.6 4.1 2.6zm2.4-1.5a.85.85 0 110-1.7.85.85 0 010 1.7z"
          />
        </svg>
      );

    case 'html':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#e34f26" d="M3.5 2.5l1.6 17.5L12 22l6.9-2 1.6-17.5H3.5z" />
          <path fill="#ef652a" d="M12 4v16.5l5.6-1.6 1.3-14.9H12z" />
          <path
            fill="#ffffff"
            d="M7.1 7h9.8l-.2 2.2H9.5l.2 2.3h6.8l-.6 6.2L12 18.8l-3.9-1.1-.3-3h2.2l.2 1.5 1.8.5 1.9-.5.2-2.5H7.7L7.1 7z"
          />
        </svg>
      );

    case 'css':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#1572b6" d="M3.5 2.5l1.6 17.5L12 22l6.9-2 1.6-17.5H3.5z" />
          <path fill="#33a9dc" d="M12 4v16.5l5.6-1.6 1.3-14.9H12z" />
          <path
            fill="#ffffff"
            d="M7.1 7h9.8l-.3 2.2H9.6l.2 2.2h6.6l-.5 6.3-3.9 1.1-3.9-1.1-.3-2.9H10l.2 1.4 1.8.5 1.8-.5.3-2.6H7.8L7.5 11h6.7l.2-1.8H7.3L7.1 7z"
          />
        </svg>
      );

    case 'scss':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#cd6799"
            d="M19.5 6.3c-1.2-2.2-5.1-2.8-9.2-1.3C6.1 6.6 3.5 9.6 4.4 11.7c.7 1.6 2.8 2 4.8 1.9-.5.8-1 1.7-1.1 2.7-.2 1.7.9 3.1 2.5 3.1 1.9 0 3.3-1.4 3.4-3.3.1-1-.3-1.9-.9-2.5 1.7-.3 3.4-1 4.6-2 1.9-1.5 2.7-3.6 1.8-5.3zm-7.1 9.8c0 1-.6 1.8-1.4 1.8-.7 0-1.1-.6-1-1.4.1-.8.6-1.6 1.2-2.2.7.4 1.2 1.1 1.2 1.8zm3.8-6.4c-1.1.8-2.6 1.3-4.1 1.5.5-.9 1.2-1.7 1.9-2.3.5.3.9.6 1.4.8h.8zm-1.1-2.1c-.9.8-1.9 1.8-2.5 3-.6.1-1.3.1-1.9 0-1.7-.1-3.1-.5-3.5-1.4-.5-1.1 1.4-3 4.3-4.1 3-1.1 5.8-.7 6.5.6.5.9 0 2-.9 2.9-.4-.4-1.1-.8-2-1z"
          />
        </svg>
      );

    case 'json':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#f5c542"
            d="M8.6 3.8c-1.8 0-2.8.9-2.8 2.6v3.2c0 1-.5 1.5-1.6 1.7v1.4c1.1.2 1.6.7 1.6 1.7v3.2c0 1.7 1 2.6 2.8 2.6h1v-1.9h-.6c-.8 0-1.1-.4-1.1-1.2v-3c0-1-.4-1.8-1.3-2.1.9-.3 1.3-1.1 1.3-2.1v-3c0-.8.3-1.2 1.1-1.2h.6V3.8h-1zm6.8 0h-1v1.9h.6c.8 0 1.1.4 1.1 1.2v3c0 1 .4 1.8 1.3 2.1-.9.3-1.3 1.1-1.3 2.1v3c0 .8-.3 1.2-1.1 1.2h-.6v1.9h1c1.8 0 2.8-.9 2.8-2.6v-3.2c0-1 .5-1.5 1.6-1.7v-1.4c-1.1-.2-1.6-.7-1.6-1.7V6.4c0-1.7-1-2.6-2.8-2.6z"
          />
        </svg>
      );

    case 'npm':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#cb3837" d="M3 3h18v18H3V3z" />
          <path fill="#ffffff" d="M6.2 6.2h11.6v11.6h-2.9V9.1h-2.9v8.7H6.2V6.2z" />
        </svg>
      );

    case 'tailwind':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#38bdf8"
            d="M12 6c-2.9 0-4.8 1.5-5.5 4.4 1.1-1.5 2.4-2 3.8-1.7.8.2 1.4.8 2.1 1.5 1.1 1.1 2.3 2.3 4.9 2.3 2.9 0 4.8-1.5 5.5-4.4-1.1 1.5-2.4 2-3.8 1.7-.8-.2-1.4-.8-2.1-1.5C15.8 7.2 14.6 6 12 6zM6.5 12.5c-2.9 0-4.8 1.5-5.5 4.4 1.1-1.5 2.4-2 3.8-1.7.8.2 1.4.8 2.1 1.5 1.1 1.1 2.3 2.3 4.9 2.3 2.9 0 4.8-1.5 5.5-4.4-1.1 1.5-2.4 2-3.8 1.7-.8-.2-1.4-.8-2.1-1.5-1.1-1.1-2.3-2.3-4.9-2.3z"
          />
        </svg>
      );

    case 'nextjs':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <circle cx="12" cy="12" r="9.5" fill="#e2e8f0" />
          <path
            fill="#0b1020"
            d="M8.5 7.5h1.8l6.7 9.6a9.5 9.5 0 01-1.5 1.2L9.9 10.2V16.5H8.5v-9zm6.1 0h1.4v6.2l-1.4-2V7.5z"
          />
        </svg>
      );

    case 'markdown':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <rect x="2" y="5" width="20" height="14" rx="2.2" fill="none" stroke="#519aba" strokeWidth="1.8" />
          <path
            fill="#519aba"
            d="M5 15.5V8.5h2l2 2.6 2-2.6h2v7h-2v-3.9l-2 2.5-2-2.5v3.9H5zm11.5.2l-2.8-3.3h1.8V8.5h2v3.9h1.8l-2.8 3.3z"
          />
        </svg>
      );

    case 'yaml':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#cb171e"
            d="M6.2 4.5l3.6 5.8 3.6-5.8H16l-4.9 7.8v6.2H8.5v-6.2L3.6 4.5h2.6z"
          />
          <path fill="#f87171" d="M16.5 9.5h4.5v2h-4.5v-2zm0 4h4.5v2h-4.5v-2zm0 4h3.2v2h-3.2v-2z" />
        </svg>
      );

    case 'shell':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="none"
            stroke="#4eaa25"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M4.5 6.5L10.5 12l-6 5.5M12 17.5h7.5"
          />
        </svg>
      );

    case 'powershell':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#2671be" d="M4.5 4.5h17l-2.5 15h-17l2.5-15z" />
          <path
            fill="none"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M7.5 8.5l4.2 3.5-4.2 3.5M12.6 15.5h3.8"
          />
        </svg>
      );

    case 'rust':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#dea584"
            d="M12 2.4l1.5 1.9 2.4-.5.6 2.3 2.3.7-.4 2.4 1.8 1.6-1.4 1.9.8 2.2-2.1 1.2-.2 2.4-2.4.1-1.2 2.1-2.2-.9-2.2.9-1.2-2.1-2.4-.1-.2-2.4-2.1-1.2.8-2.2-1.4-1.9 1.8-1.6-.4-2.4 2.3-.7.6-2.3 2.4.5L12 2.4zm0 4.8a4.8 4.8 0 100 9.6 4.8 4.8 0 000-9.6z"
          />
          <path
            fill="#0b1020"
            d="M9.5 8.8h3.4c1.3 0 2.1.7 2.1 1.9 0 .9-.5 1.5-1.3 1.7l1.5 2.8h-1.8l-1.3-2.6H11v2.6H9.5V8.8zm1.5 1.3v1.6h1.6c.6 0 1-.3 1-.8s-.4-.8-1-.8H11z"
          />
        </svg>
      );

    case 'go':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#00add8"
            d="M1.8 9.8h4.8l-.6 1.4H1.2l.6-1.4zm-1 2.6h4.2l-.6 1.4H.2l.6-1.4zm2.2 2.5h3.5l-.6 1.4H2.4l.6-1.4zm10.2-5.4c-3.1 0-5.4 2-5.4 4.8 0 2.7 2 4.5 4.9 4.5 1.9 0 3.3-.7 4.2-1.7v-3.5h-4.3v1.8h2.2v1c-.4.4-1.1.7-2 .7-1.7 0-2.8-1.1-2.8-2.8 0-1.7 1.2-2.9 3-2.9 1.1 0 1.9.4 2.5 1.1l1.5-1.5c-.9-1-2.2-1.5-3.8-1.5zm6.4 0c-2.6 0-4.4 1.9-4.4 4.6 0 2.7 1.8 4.7 4.4 4.7 2.6 0 4.4-2 4.4-4.7 0-2.7-1.8-4.6-4.4-4.6zm0 1.9c1.3 0 2.2 1.1 2.2 2.7s-.9 2.8-2.2 2.8-2.2-1.1-2.2-2.8.9-2.7 2.2-2.7z"
          />
        </svg>
      );

    case 'java':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#f89820"
            d="M11.8 3.2c1.4 1.5-.8 2.8-.6 4.4.2 1.1 1.6 1.6 1 3.1-1.3-.9-2.3-1.8-2.1-3.3.1-1.4 1.5-2.4 1.7-4.2zm3.2 1.3c.8 1.1-.5 2.1-.3 3.2.1.8 1 1.3.7 2.4-.9-.6-1.6-1.4-1.5-2.5.1-1 1-1.8 1.1-3.1z"
          />
          <path
            fill="#5382a1"
            d="M6 12h9.5v4c0 2.2-1.8 4-4 4h-1.5c-2.2 0-4-1.8-4-4v-4zm9.5 1h1.8c1.1 0 2 .9 2 2s-.9 2-2 2h-1.8v-4zM5.2 21h12.6v1.4H5.2V21z"
          />
        </svg>
      );

    case 'c':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#5c6bc0" d="M12 2.2l8.5 4.9v9.8L12 21.8l-8.5-4.9V7.1L12 2.2z" />
          <path
            fill="#ffffff"
            d="M15.8 14.9a4.7 4.7 0 01-3.8 1.8c-2.7 0-4.7-2-4.7-4.7S9.3 7.3 12 7.3c1.6 0 3 .7 3.8 1.9l-1.9 1.1c-.4-.6-1.1-1-1.9-1-1.5 0-2.5 1.1-2.5 2.7s1 2.7 2.5 2.7c.8 0 1.5-.4 1.9-1l1.9 1.2z"
          />
        </svg>
      );

    case 'cpp':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#00599c" d="M12 2.2l8.5 4.9v9.8L12 21.8l-8.5-4.9V7.1L12 2.2z" />
          <path
            fill="#ffffff"
            d="M12.8 14.5a3.7 3.7 0 01-3.2 1.7c-2.2 0-3.8-1.7-3.8-4.2s1.6-4.2 3.8-4.2c1.4 0 2.6.6 3.2 1.7l-1.5.9c-.3-.5-.9-.9-1.7-.9-1.2 0-2 .9-2 2.5s.8 2.5 2 2.5c.8 0 1.4-.4 1.7-.9l1.5.9zm2.3-3.2h.9v.9h.9v.9H16v.9h-.9v-.9h-.9v-.9h.9v-.9zm3.5 0h.9v.9h.9v.9h-.9v.9h-.9v-.9h-.9v-.9h.9v-.9z"
          />
        </svg>
      );

    case 'csharp':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#68217a" d="M12 2.2l8.5 4.9v9.8L12 21.8l-8.5-4.9V7.1L12 2.2z" />
          <path
            fill="#ffffff"
            d="M13 14.6a3.7 3.7 0 01-3.2 1.7c-2.2 0-3.8-1.7-3.8-4.3s1.6-4.3 3.8-4.3c1.4 0 2.6.7 3.2 1.7l-1.5.9c-.3-.5-.9-.9-1.7-.9-1.2 0-2 .9-2 2.6s.8 2.6 2 2.6c.8 0 1.4-.4 1.7-.9l1.5.9zm2.3-4.3h.9l-.2 1.1h.9l.2-1.1h.9l-.2 1.1h.8v.8h-1l-.2 1h1v.8h-1.1l-.2 1.1h-.9l.2-1.1h-.9l-.2 1.1h-.9l.2-1.1h-.7v-.8h.9l.2-1h-.9v-.8h1l.2-1.1zm.5 1.9l-.2 1h.9l.2-1h-.9z"
          />
        </svg>
      );

    case 'ruby':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#cc342d" d="M6.8 4h10.4l4.3 5.2L12 20.5 2.5 9.2 6.8 4z" />
          <path fill="#f87171" fillOpacity="0.45" d="M6.8 4L12 9.2 17.2 4H6.8zM2.5 9.2h19L12 20.5 2.5 9.2z" />
        </svg>
      );

    case 'php':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <ellipse cx="12" cy="12" rx="10.5" ry="6.2" fill="#777bb4" />
          <path
            fill="#ffffff"
            d="M5 14.5l.9-4.5h2c1 0 1.6.5 1.4 1.5-.2 1-.9 1.6-2 1.6H6.2l-.3 1.4H5zm1.4-2.2h.8c.5 0 .9-.3 1-.8.1-.5-.2-.7-.7-.7h-.8l-.3 1.5zm3.3 2.2l1.2-6h1l-.3 1.5h.9c1 0 1.4.6 1.2 1.6l-.5 2.9h-1l.5-2.6c.1-.5-.1-.8-.6-.8h-.8l-.7 3.4H9.7zm4.6 0l.9-4.5h2c1 0 1.6.5 1.4 1.5-.2 1-.9 1.6-2 1.6h-1.1l-.3 1.4h-.9zm1.4-2.2h.8c.5 0 .9-.3 1-.8.1-.5-.2-.7-.7-.7h-.8l-.3 1.5z"
          />
        </svg>
      );

    case 'swift':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#f05138"
            d="M20.5 16.4c.5 1.3.1 2.7-.6 3.5 0 0-1.2-1.4-3-1.4-1.6 0-2.6 1.4-5.7 1.4-4.7 0-7.7-3.4-8.7-5.1 2.1 1.4 4.8 1.7 6.8 1-2.8-1.9-5.2-4.8-6.4-7.4 1.9 1.5 4.4 3.2 7 4.4-1.5-2-3.4-4.5-4.3-6.6 3.1 2.5 6.8 5.2 9.4 6.5 1.3-2.6.9-6.2-.9-8.8 4.4 2.4 6.8 7.5 5.1 11.4.4.4.9.8 1.3 1.1z"
          />
        </svg>
      );

    case 'kotlin':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <defs>
            <linearGradient id={ktGradId} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#7f52ff" />
              <stop offset="55%" stopColor="#c711e1" />
              <stop offset="100%" stopColor="#e44857" />
            </linearGradient>
          </defs>
          <path fill={`url(#${ktGradId})`} d="M3.5 3.5h17L12 12l8.5 8.5h-17V3.5z" />
        </svg>
      );

    case 'dart':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#00b4ab" d="M6.2 6.2L15.6 3l5.4 5.4v9.4L6.2 6.2z" />
          <path fill="#0175c2" d="M6.2 6.2L3 15.6l5.4 5.4h9.4L6.2 6.2z" />
          <path fill="#29b6f6" d="M6.2 6.2l11.6 11.6L21 17.8V8.4L6.2 6.2z" fillOpacity="0.65" />
        </svg>
      );

    case 'elixir':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#8b5cf6"
            d="M12.3 2.5c-2.6 2.8-6.3 7.6-6.3 12.1 0 3.9 2.7 6.9 6.3 6.9 3.6 0 6-2.8 6-6.6 0-3.1-2-6.1-3.3-8.1-.9-1.4-1.9-2.8-2.7-4.3z"
          />
          <path fill="#c4b5fd" fillOpacity="0.45" d="M12.3 4.5c-.8 2.9-.8 7.5 1.8 11.4 1.3 1.9.7 4-1.5 4.8 2.4-.2 4.1-2.4 4.1-5.6 0-3.5-2.6-7.7-4.4-10.6z" />
        </svg>
      );

    case 'lua':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <circle cx="11.2" cy="12.8" r="7.4" fill="#2c5aff" />
          <circle cx="14.2" cy="9.8" r="2.1" fill="#ffffff" />
          <circle cx="19.2" cy="4.8" r="2.1" fill="#60a5fa" />
        </svg>
      );

    case 'r':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <ellipse cx="11" cy="11.5" rx="8.5" ry="6" fill="none" stroke="#94a3b8" strokeWidth="2.2" />
          <path
            fill="#276dc3"
            d="M9.5 7.5h4.8c2.2 0 3.7 1.2 3.7 3.1 0 1.4-.8 2.4-2.1 2.8l2.5 4.6h-2.6l-2.2-4.2h-1.8V18H9.5V7.5zm2.3 1.9v2.6h2.2c1 0 1.6-.5 1.6-1.3 0-.8-.6-1.3-1.6-1.3h-2.2z"
          />
        </svg>
      );

    case 'haskell':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#5e5086" d="M3 18.5l4.4-6.5L3 5.5h2.9l4.4 6.5-4.4 6.5H3z" />
          <path fill="#8f4e8b" d="M7.6 18.5L12 12 7.6 5.5h2.9l8.7 13h-2.9l-2.7-4-2.7 4H7.6z" />
          <path fill="#a855f7" d="M16.1 13.8l-1.4-2H21v2h-4.9zm-2.3-3.4l-1.4-2H21v2h-7.2z" />
        </svg>
      );

    case 'scala':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#dc322f" d="M5 6.8l14-2.6v3.6L5 10.4V6.8zm0 5.4l14-2.6v3.6L5 15.8v-3.6zm0 5.4l14-2.6v3.6L5 21.2v-3.6z" />
        </svg>
      );

    case 'perl':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <circle cx="12" cy="12" r="8.5" fill="none" stroke="#38bdf8" strokeWidth="1.8" />
          <path fill="#38bdf8" d="M8.5 15.5c.8-4 2.4-7 5-7 1.4 0 2.5 1 2.5 2.4 0 1.6-1.3 2.8-3 2.8h-1.8l-.4 1.8H8.5z" />
        </svg>
      );

    case 'groovy':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#4298b8" d="M12 3l2.6 5.8 6.4.6-4.8 4.2 1.4 6.2L12 16.5l-5.6 3.3 1.4-6.2L3 9.4l6.4-.6L12 3z" />
        </svg>
      );

    case 'sql':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <ellipse cx="12" cy="6.2" rx="7.5" ry="2.8" fill="#e38c00" />
          <path
            fill="#f59e0b"
            d="M4.5 9v3c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V9c-1.7 1.1-4.4 1.7-7.5 1.7S6.2 10.1 4.5 9zm0 5.4v3.2c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-3.2c-1.7 1.1-4.4 1.7-7.5 1.7s-5.8-.6-7.5-1.7z"
          />
        </svg>
      );

    case 'docker':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#2496ed"
            d="M13 6h2.4v2.2H13V6zm-3 0h2.4v2.2H10V6zM7 9h2.4v2.2H7V9zm3 0h2.4v2.2H10V9zm3 0h2.4v2.2H13V9zm-9 0h2.4v2.2H4V9zm15.2 2.4c-.6-.4-1.8-.5-2.4-.2-.2-1-.9-1.9-1.7-2.4l-.4-.3-.3.4c-.4.7-.5 1.8-.2 2.5H2.8c-.2 2.9 1.6 6.6 6.8 6.6 4.7 0 8.1-2.1 9.8-5.8.7.1 2 .1 2.7-1.1l.2-.4-.3-.3c-.7-.5-1.9-.3-2.8 1z"
          />
        </svg>
      );

    case 'git':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#f05032"
            d="M21.2 10.9L13.1 2.8a1.6 1.6 0 00-2.2 0L9.2 4.5l2.1 2.1a1.9 1.9 0 012.4 2.4l2 2a1.9 1.9 0 11-1.1 1.1l-1.9-1.9v5a1.9 1.9 0 11-1.5 0V9.9a1.9 1.9 0 01-1-2.5L8.1 5.3 2.8 10.6a1.6 1.6 0 000 2.2l8.1 8.1a1.6 1.6 0 002.2 0l8.1-8.1a1.6 1.6 0 000-1.9z"
          />
        </svg>
      );

    case 'env':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="none"
            stroke="#eab308"
            strokeWidth="2"
            strokeLinecap="round"
            d="M4 7h6m4 0h6M4 12h10m4 0h2M4 17h3m4 0h9"
          />
          <circle cx="12" cy="7" r="2" fill="#eab308" />
          <circle cx="16" cy="12" r="2" fill="#eab308" />
          <circle cx="9" cy="17" r="2" fill="#eab308" />
        </svg>
      );

    case 'vue':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="#41b883" d="M2 4.5h4.2L12 14.3 17.8 4.5H22L12 21.5 2 4.5z" />
          <path fill="#35495e" d="M6.2 4.5H9.8L12 8.4l2.2-3.9h3.6L12 14.3 6.2 4.5z" />
        </svg>
      );

    case 'svelte':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="#ff3e00"
            d="M18.3 5.2c-1.7-2.4-5.1-3-7.6-1.4L6.4 6.5c-1.8 1.2-2.7 3.3-2.3 5.4.2 1 .7 1.8 1.4 2.4-.5.9-.7 2-.5 3 .4 2.4 2.6 4.1 5 3.9.9-.1 1.7-.4 2.5-.9l4.3-2.7c1.8-1.2 2.7-3.3 2.3-5.4-.2-1-.7-1.8-1.4-2.4.5-.9.7-2 .5-3-.1-.6-.4-1.1-.7-1.6z"
          />
          <path
            fill="#ffffff"
            d="M11 18.2c-1.4.2-2.7-.7-3-2-.1-.5 0-1 .2-1.4l.2-.4.4.3c.7.5 1.5.9 2.4 1l.2.1v.3c0 .4.2.7.5.9.4.2.9.2 1.3-.1l4.3-2.7c.5-.3.7-.9.6-1.5-.1-.4-.4-.8-.8-1l-.5-.2-.2.1c-.4.3-.9.3-1.4 0-.4-.2-.7-.7-.6-1.2.1-.6.6-1.1 1.2-1.1.3 0 .6.1.9.3.1 0 .2.1.3.2l.4.2c-.3-.5-.9-.8-1.5-.8-.4 0-.9.1-1.2.3L10.3 12c-.5.3-.7.9-.6 1.5.1.4.4.8.8 1l.5.2.2-.1c.4-.3.9-.3 1.4 0 .4.2.7.7.6 1.2-.1.6-.6 1.1-1.2 1.1-.3 0-.6-.1-.9-.3z"
          />
        </svg>
      );

    case 'graphql':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <g fill="none" stroke="#e10098" strokeWidth="1.5">
            <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" />
            <polygon points="12,3.5 19.5,16.5 4.5,16.5" />
          </g>
          <circle cx="12" cy="3" r="1.6" fill="#e10098" />
          <circle cx="20" cy="7.5" r="1.6" fill="#e10098" />
          <circle cx="20" cy="16.5" r="1.6" fill="#e10098" />
          <circle cx="12" cy="21" r="1.6" fill="#e10098" />
          <circle cx="4" cy="16.5" r="1.6" fill="#e10098" />
          <circle cx="4" cy="7.5" r="1.6" fill="#e10098" />
        </svg>
      );

    case 'xml':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="none"
            stroke="#e37933"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.3 5.5l-2.6 13"
          />
        </svg>
      );

    case 'svg':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path fill="none" stroke="#ffb13b" strokeWidth="1.9" d="M5 17C5 9 19 15 19 7" />
          <circle cx="5" cy="17" r="2.2" fill="#ffb13b" />
          <circle cx="19" cy="7" r="2.2" fill="#ffb13b" />
          <rect x="10.2" y="10.2" width="3.6" height="3.6" fill="#ffb13b" />
        </svg>
      );

    case 'image':
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <rect x="3" y="4.5" width="18" height="15" rx="2" fill="none" stroke="#26a69a" strokeWidth="1.8" />
          <circle cx="8.5" cy="9.5" r="1.6" fill="#26a69a" />
          <path fill="#26a69a" d="M5.2 17.2l4.4-4.5 2.9 2.8 3.2-3.8 3.1 5.5H5.2z" />
        </svg>
      );

    default:
      return (
        <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" role="img">
          <path
            fill="none"
            stroke="#8b9bb4"
            strokeWidth="1.8"
            strokeLinejoin="round"
            d="M6 3.2h8l4 4v13.6H6V3.2z"
          />
          <path fill="none" stroke="#8b9bb4" strokeWidth="1.8" strokeLinejoin="round" d="M14 3.2v4h4" />
          <path stroke="#8b9bb4" strokeWidth="1.7" strokeLinecap="round" d="M8.8 11.5h6.4M8.8 14.8h6.4M8.8 18h4" />
        </svg>
      );
  }
}

export function getLanguageGlyph(name, size = 'md') {
  return <FileLanguageIcon name={name} size={size} />;
}

export default FileLanguageIcon;
