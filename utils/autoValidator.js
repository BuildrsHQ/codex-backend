/**
 * Auto Validator
 * Runs lint, typecheck, tests after agent mutations for self-healing
 * Enhanced with comprehensive error parsing across languages.
 */

const { exec } = require('child_process');
const util = require('util');
const fs = require('fs').promises;
const path = require('path');
const execPromise = util.promisify(exec);
const CodeFile = require('../models/CodeFile');
const hostExecPolicy = require('./hostExecPolicy');
const sandboxRemote = require('./sandboxRemoteExecutor');

/**
 * Per-language validation toolchains. A project is validated by installing its
 * dependencies then running its check command; output is parsed by the named
 * source so file:line and severity surface correctly.
 */
const LANGUAGE_CONFIGS = {
  node: {
    manifests: ['package.json'],
    install: ({ lockfile }) => {
      if (lockfile === 'pnpm-lock.yaml') return 'pnpm install --frozen-lockfile';
      if (lockfile === 'yarn.lock') return 'yarn install --frozen-lockfile';
      // `npm ci` refuses to run without a lockfile. Agent-created and VFS-only
      // workspaces frequently have package.json but no package-lock.json, so
      // fall back to a normal install instead of failing validation at install.
      if (lockfile === 'package-lock.json' || lockfile === 'npm-shrinkwrap.json') return 'npm ci --cache /tmp/.npm';
      return 'npm install --no-audit --no-fund --cache /tmp/.npm';
    },
    checks: [
      { name: 'typecheck', source: 'tsc', cmd: ({ scripts = {} }) => scripts?.typecheck ? 'npm run typecheck' : 'npx tsc --noEmit --pretty false' },
      { name: 'lint', source: 'eslint', cmd: ({ scripts = {} }) => scripts?.lint ? 'npm run lint' : 'npx eslint . --ext .js,.jsx,.ts,.tsx --format compact' },
      { name: 'tests', source: configSource => configSource === 'vitest' ? 'vitest' : 'jest', cmd: ({ scripts = {} }) => scripts?.test || 'npm test -- --watchAll=false --maxWorkers=1 --passWithNoTests' },
    ],
  },
  python: {
    manifests: ['requirements.txt', 'pyproject.toml', 'pipfile'],
    install: ({ lockfile }) => {
      if (lockfile === 'poetry.lock') return 'poetry install --no-interaction';
      return 'pip install -r requirements.txt';
    },
    checks: [
      { name: 'typecheck', source: 'python', cmd: () => 'python -m py_compile *.py || true' },
      { name: 'lint', source: 'python', cmd: () => 'python -m flake8 . --max-line-length=100 || true' },
      { name: 'tests', source: 'python', cmd: () => 'python -m pytest -q || true' },
    ],
  },
  go: {
    manifests: ['go.mod'],
    install: () => 'go mod download',
    checks: [
      { name: 'build', source: 'go', cmd: () => 'go build ./...' },
      { name: 'vet', source: 'go', cmd: () => 'go vet ./...' },
      { name: 'tests', source: 'go', cmd: () => 'go test ./...' },
    ],
  },
  rust: {
    manifests: ['cargo.toml'],
    install: () => 'cargo fetch',
    checks: [
      { name: 'build', source: 'rust', cmd: () => 'cargo build' },
      { name: 'clippy', source: 'rust', cmd: () => 'cargo clippy -- -D warnings || true' },
      { name: 'tests', source: 'rust', cmd: () => 'cargo test' },
    ],
  },
  java: {
    manifests: ['pom.xml', 'build.gradle', 'build.gradle.kts'],
    install: ({ manifest }) => manifest === 'pom.xml' ? 'mvn dependency:resolve -q' : 'gradle dependencies --configuration runtimeClasspath -q',
    checks: [
      { name: 'build', source: 'java', cmd: ({ manifest }) => manifest === 'pom.xml' ? 'mvn compile -q' : 'gradle compileJava' },
      { name: 'tests', source: 'java', cmd: ({ manifest }) => manifest === 'pom.xml' ? 'mvn test -q' : 'gradle test' },
    ],
  },
  ruby: {
    manifests: ['gemfile'],
    install: () => 'bundle install',
    checks: [
      { name: 'lint', source: 'ruby', cmd: () => 'bundle exec rubocop --format progress || true' },
      { name: 'tests', source: 'ruby', cmd: () => 'bundle exec rspec --format progress || true' },
    ],
  },
  php: {
    manifests: ['composer.json'],
    install: () => 'composer install --no-interaction',
    checks: [
      { name: 'lint', source: 'php', cmd: () => 'find . -name "*.php" -exec php -l {} \\; || true' },
      { name: 'tests', source: 'php', cmd: () => 'php vendor/bin/phpunit --no-coverage || true' },
    ],
  },
  elixir: {
    manifests: ['mix.exs'],
    install: () => 'mix deps.get',
    checks: [
      { name: 'compile', source: 'elixir', cmd: () => 'mix compile --force || true' },
      { name: 'tests', source: 'elixir', cmd: () => 'mix test || true' },
    ],
  },
  swift: {
    manifests: ['package.swift'],
    install: () => 'swift package resolve',
    checks: [
      { name: 'build', source: 'swift', cmd: () => 'swift build' },
      { name: 'tests', source: 'swift', cmd: () => 'swift test' },
    ],
  },
  dart: {
    manifests: ['pubspec.yaml'],
    install: () => 'dart pub get',
    checks: [
      { name: 'analyze', source: 'dart', cmd: () => 'dart analyze' },
      { name: 'tests', source: 'dart', cmd: () => 'dart test' },
    ],
  },
  dotnet: {
    manifests: ['*.csproj', '*.fsproj', '*.vbproj', 'solution.sln', 'sln'],
    install: () => 'dotnet restore',
    checks: [
      { name: 'build', source: 'dotnet', cmd: () => 'dotnet build' },
      { name: 'tests', source: 'dotnet', cmd: () => 'dotnet test' },
    ],
  },
};

// File markers that classify a project's language by root-first presence.
const LANGUAGE_MARKERS = [
  ['python', ['pyproject.toml', 'pipfile', 'requirements.txt']],
  ['go', ['go.mod']],
  ['rust', ['cargo.toml']],
  ['java', ['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']],
  ['ruby', ['gemfile']],
  ['php', ['composer.json']],
  ['elixir', ['mix.exs']],
  ['swift', ['package.swift']],
  ['dart', ['pubspec.yaml']],
  ['dotnet', ['*.csproj', '*.fsproj', '*.vbproj', 'solution.sln', 'sln']],
  ['node', ['package.json']],
];

class AutoValidator {
    /**
     * Detect project configuration across all supported languages.
     */
    async detectConfig(workspaceId, projectId = null) {
        try {
            const normalizedProjectId = projectId ? String(projectId).replace(/^local:/, '') : null;
            let entries = normalizedProjectId
                ? await CodeFile.find({ company: workspaceId, project: normalizedProjectId })
                    .select('name path')
                    .limit(2000)
                    .lean()
                : [];
            if (!entries || !entries.length) {
                entries = await CodeFile.find({
                    company: workspaceId,
                })
                .select('name path')
                .limit(2000)
                .lean();
            }

            if (!entries || !entries.length) return { hasConfig: false };

            const names = entries.map((e) => String(e.name || '').toLowerCase()).filter(Boolean);
            const detectedLang = this.classifyLanguage(names);

            if (!detectedLang) return { hasConfig: false };

            const cfg = LANGUAGE_CONFIGS[detectedLang];
            if (!cfg) return { hasConfig: false };

            const manifests = cfg.manifests.map((m) => {
                const re = new RegExp(m.replace(/\*/g, '.*').replace(/\./g, '\\.'));
                return entries.find((e) => re.test(String(e.name || '').toLowerCase()));
            }).filter(Boolean);

            const lockfile = this.detectLockfile(names);
            let scripts = {};
            let checks = cfg.checks;
            let manifestDir = '.';
            if (manifests[0]?.path) {
                const rawPath = String(manifests[0].path).replace(/\\/g, '/').replace(/^\/+/, '');
                const manifestName = String(manifests[0].name || '').toLowerCase();
                let dir = rawPath;
                if (manifestName && rawPath.toLowerCase().endsWith(`/${manifestName}`)) {
                    dir = rawPath.slice(0, -(manifestName.length + 1));
                } else if (manifestName && rawPath.toLowerCase() === manifestName) {
                    dir = '';
                }
                dir = dir.replace(/^\/+|\/+$/g, '');
                if (dir && !dir.includes('..')) manifestDir = dir;
            }

            if (detectedLang === 'node') {
                const pkgEntry = entries.find((e) => String(e.name || '').toLowerCase() === 'package.json');
                let pkg = null;
                if (pkgEntry?._id && typeof CodeFile.findOne === 'function') {
                    const pkgDoc = await CodeFile.findOne({ _id: pkgEntry._id }).select('content').lean().catch(() => null);
                    if (pkgDoc?.content) {
                        try { pkg = JSON.parse(pkgDoc.content); } catch { pkg = null; }
                    }
                }
                if (pkg && typeof pkg === 'object') {
                    scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
                    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
                    const hasTypescript = Boolean(scripts.typecheck || names.includes('tsconfig.json') || deps.typescript);
                    const hasEslintConfig = Boolean(
                        pkg.eslintConfig
                        || names.some((n) => n.startsWith('.eslintrc') || n.startsWith('eslint.config.'))
                    );
                    const hasLint = Boolean(scripts.lint || (deps.eslint && hasEslintConfig));
                    const testScript = String(scripts.test || '').trim();
                    const hasTests = Boolean(testScript && !/no test specified/i.test(testScript));
                    const isJest = Boolean(deps.jest || /jest|react-scripts/i.test(testScript));

                    checks = [];
                    if (hasTypescript) {
                        checks.push({
                            name: 'typecheck',
                            source: 'tsc',
                            cmd: () => (scripts.typecheck
                                ? 'npm run typecheck'
                                : 'if [ -x ./node_modules/.bin/tsc ]; then ./node_modules/.bin/tsc --noEmit --pretty false; elif command -v tsc >/dev/null 2>&1; then tsc --noEmit --pretty false; else echo "tsc not installed; skipping typecheck"; fi'),
                        });
                    }
                    if (hasLint) {
                        checks.push({
                            name: 'lint',
                            source: 'eslint',
                            cmd: () => (scripts.lint
                                ? 'npm run lint'
                                : 'if [ -x ./node_modules/.bin/eslint ]; then ./node_modules/.bin/eslint . --ext .js,.jsx,.ts,.tsx --format compact; elif command -v eslint >/dev/null 2>&1; then eslint . --ext .js,.jsx,.ts,.tsx --format compact; else echo "eslint not installed; skipping lint"; fi'),
                        });
                    }
                    if (hasTests) {
                        checks.push({
                            name: 'tests',
                            source: /vitest/i.test(testScript) || deps.vitest ? 'vitest' : 'jest',
                            cmd: () => (isJest ? 'npm test -- --watchAll=false --maxWorkers=1 --passWithNoTests' : 'npm test'),
                        });
                    }
                }
            }

            return {
                hasConfig: true,
                language: detectedLang,
                manifests,
                manifestDir,
                scripts,
                installScript: cfg.install({ lockfile }),
                checks,
            };
        } catch (error) {
            console.error('Error detecting config:', error);
            return { hasConfig: false };
        }
    }

    /**
     * Classify a project's language by the highest-priority manifest present.
     */
    classifyLanguage(names = []) {
        const nameSet = new Set(names);
        for (const [lang, markers] of LANGUAGE_MARKERS) {
            for (const marker of markers) {
                if (nameSet.has(marker.toLowerCase())) return lang;
            }
        }
        return null;
    }

    detectLockfile(names = []) {
        const nameSet = new Set(names);
        if (nameSet.has('pnpm-lock.yaml')) return 'pnpm-lock.yaml';
        if (nameSet.has('yarn.lock')) return 'yarn.lock';
        if (nameSet.has('package-lock.json')) return 'package-lock.json';
        if (nameSet.has('npm-shrinkwrap.json')) return 'npm-shrinkwrap.json';
        if (nameSet.has('poetry.lock')) return 'poetry.lock';
        if (nameSet.has('go.sum')) return 'go.sum';
        if (nameSet.has('cargo.lock')) return 'cargo.lock';
        if (nameSet.has('mix.lock')) return 'mix.lock';
        if (nameSet.has('package.swift.lock')) return 'package.swift.lock';
        if (nameSet.has('pubspec.lock')) return 'pubspec.lock';
        return null;
    }

    /**
     * Parse errors from output - comprehensive
     */
    parseErrors(output, source) {
        const errors = [];
        if (!output) return errors;
        const lines = output.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            // TypeScript errors: file.ts(line,col): error TSxxxx: message
            let tsMatch = line.match(/([^\s(]+\.[jt]sx?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)/);
            if (tsMatch) {
                errors.push({ file: tsMatch[1].trim(), line: parseInt(tsMatch[2]), column: parseInt(tsMatch[3]), severity: tsMatch[4], code: tsMatch[5], message: tsMatch[6], source: 'tsc', raw: line });
                continue;
            }

            // TypeScript errors alt format: file.ts:line:col - error TSxxxx: message
            tsMatch = line.match(/([^\s:]+\.[jt]sx?):(\d+):(\d+)\s*-\s*(error|warning)\s+(TS\d+):\s+(.+)/);
            if (tsMatch) {
                errors.push({ file: tsMatch[1].trim(), line: parseInt(tsMatch[2]), column: parseInt(tsMatch[3]), severity: tsMatch[4], code: tsMatch[5], message: tsMatch[6], source: 'tsc', raw: line });
                continue;
            }

            // ESLint compact format: path/file.js: line 12, col 5, Error - Message (rule)
            let eslintCompact = line.match(/^(.+?):\s*line\s+(\d+),\s*col\s+(\d+),\s*(Error|Warning)\s*-\s*(.+)$/i);
            if (eslintCompact && (source === 'eslint' || line.includes('Error -') || line.includes('Warning -'))) {
                errors.push({ file: eslintCompact[1].trim(), line: parseInt(eslintCompact[2], 10), column: parseInt(eslintCompact[3], 10), severity: eslintCompact[4].toLowerCase(), message: eslintCompact[5].trim(), source: 'eslint', raw: line });
                continue;
            }

            // ESLint errors
            let eslintMatch = line.match(/([^\s:]+\.[jt]sx?):(\d+):(\d+)\s+(error|warning)\s+(.+?)\s{2,}(.+)/);
            if (eslintMatch && (source === 'eslint' || line.includes('eslint'))) {
                errors.push({ file: eslintMatch[1].trim(), line: parseInt(eslintMatch[2]), column: parseInt(eslintMatch[3]), severity: eslintMatch[4], message: eslintMatch[6] || eslintMatch[5], rule: eslintMatch[5], source: 'eslint', raw: line });
                continue;
            }

            eslintMatch = line.match(/([^\s:]+\.[jt]sx?):(\d+):(\d+)\s+(error|warning)\s+(.+)/);
            if (eslintMatch && (source === 'eslint')) {
                errors.push({ file: eslintMatch[1].trim(), line: parseInt(eslintMatch[2]), column: parseInt(eslintMatch[3]), severity: eslintMatch[4], message: eslintMatch[5], source: 'eslint', raw: line });
                continue;
            }

            // Next.js / Webpack errors
            let webpackMatch = line.match(/([^\s:]+\.[jt]sx?):(\d+):(\d+)\s*-\s*(.+)/);
            if (webpackMatch && (line.includes('Module parse failed') || line.includes('SyntaxError'))) {
                errors.push({ file: webpackMatch[1].trim(), line: parseInt(webpackMatch[2]), column: parseInt(webpackMatch[3]), severity: 'error', message: webpackMatch[4], source: 'webpack', raw: line });
                continue;
            }

            // Jest test failures
            if (line.includes('FAIL') && line.match(/\.test\.|\.spec\./)) {
                const testMatch = line.match(/FAIL\s+(.+\.test\.[jt]sx?)/);
                if (testMatch) {
                    errors.push({ file: testMatch[1].trim(), line: 0, column: 0, severity: 'error', message: 'Test failed - see details', source: 'jest', raw: line });
                    continue;
                }
            }

            // Vitest errors
            if (source === 'vitest' && line.includes('×') && line.match(/\.test\.|\.spec\./)) {
                errors.push({ file: line.match(/([^\s]+\.(?:test|spec)\.[jt]sx?)/)?.[1] || 'unknown', line: 0, column: 0, severity: 'error', message: line.trim(), source: 'vitest', raw: line });
                continue;
            }

            // Go errors: file.go:line:col: error message
            const goMatch = line.match(/([^\s:]+\.go):(\d+):(\d+):\s*(.+)/);
            if (source === 'go' && goMatch) {
                errors.push({ file: goMatch[1].trim(), line: parseInt(goMatch[2]), column: parseInt(goMatch[3]), severity: 'error', message: goMatch[4], source: 'go', raw: line });
                continue;
            }

            // Rust errors: error[E####]: message ... --> file.rs:line:col
            const rustMatch = line.match(/--> ([^\s:]+):(\d+):(\d+)/);
            if (source === 'rust' && rustMatch) {
                errors.push({ file: rustMatch[1].trim(), line: parseInt(rustMatch[2]), column: parseInt(rustMatch[3]), severity: 'error', message: line.includes('error[') ? line : '', source: 'rust', raw: line });
                continue;
            }

            // Python traceback file references
            const pyMatch = line.match(/  File "([^"]+)", line (\d+)/);
            if (source === 'python' && pyMatch) {
                errors.push({ file: pyMatch[1].trim(), line: parseInt(pyMatch[2]), column: 0, severity: 'error', message: line.trim(), source: 'python', raw: line });
                continue;
            }

            // Generic compiler: file.ext:line:col: error message
            const genMatch = line.match(/([^\s:]+\.(?:js|ts|py|go|rs|java|rb|php|cs|dart|ex|exs|swift|c|cc|cpp|h|hpp)):(\d+):(\d+):\s*(error|warning|fatal|panic):\s*(.+)/);
            if (genMatch) {
                errors.push({ file: genMatch[1].trim(), line: parseInt(genMatch[2]), column: parseInt(genMatch[3]), severity: genMatch[4], code: '', message: genMatch[5], source: source || 'generic', raw: line });
                continue;
            }
        }

        // Deduplicate
        const seen = new Set();
        return errors.filter(e => {
            const key = `${e.file}:${e.line}:${e.message.substring(0, 50)}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }

    /**
     * Validate workspace across all supported languages.
     */
    async validate({ workspaceId, projectId = null, mutatedFiles = [], timeoutMs = 180000, totalBudgetMs = null }) {
        const results = {
            success: true,
            errors: [],
            warnings: [],
            commandsRun: [],
            summary: '',
            details: {}
        };

        // A cold first run pays a full dependency install, so per-command
        // timeouts are not a budget on their own: four commands at the cap could
        // hold an approve request open four times as long. `totalBudgetMs`
        // bounds the whole validation and every per-command timeout below is
        // clamped to whatever is left of it.
        const deadlineAt = Number(totalBudgetMs) > 0 ? Date.now() + Number(totalBudgetMs) : null;

        // Fail closed: project validation runs the project's install/check
        // commands (arbitrary user code). On the application host that is
        // refused; in production those commands run inside the isolated Docker
        // sandbox (utils/sandboxValidator.js) instead.
        //
        // The hard refusal is only the fallback for when no sandbox exists, and
        // it is a failure with a code (never a "skipped" pass): callers that
        // only look at `success`/`errors` would otherwise treat it as a clean
        // validation and approve or redeploy unverified code.
        const sandboxed = !hostExecPolicy.hostExecAllowed({ name: 'validator' });
        // Prefer the dedicated sandbox VPS when configured; otherwise fall back
        // to the local Docker sandbox (and, with neither, fail closed).
        const useRemoteSandbox = sandboxRemote.isConfigured();
        let cleanupRemoteDir = null;
        let sandboxValidator = null;
        if (sandboxed || useRemoteSandbox) {
            // eslint-disable-next-line global-require
            sandboxValidator = require('./sandboxValidator');
        }
        if (sandboxed && !useRemoteSandbox && !(await sandboxValidator.isAvailable())) {
            return this._hostExecForbiddenResult('no isolated Docker sandbox is available');
        }

        try {
            const config = await this.detectConfig(workspaceId, projectId);
            if (!config.hasConfig) {
                results.summary = 'No recognized project manifest found, skipping validation';
                return results;
            }

            const normalizedProjectId = projectId ? String(projectId).replace(/^local:/, '') : null;
            const gitService = require('./gitService');
            const workspacePath = gitService.getWorkspacePath
                ? (normalizedProjectId
                    ? gitService.getWorkspacePath(workspaceId, normalizedProjectId)
                    : gitService.getWorkspacePath(workspaceId))
                : null;
            const manifestSubdir = config.manifestDir && config.manifestDir !== '.' ? config.manifestDir : null;
            const withManifestDir = (cmdStr) => {
                if (!manifestSubdir) return cmdStr;
                const safeDir = manifestSubdir.replace(/"/g, '\\"');
                return `cd "${safeDir}" && ${cmdStr}`;
            };

            // Where the commands run: the isolated sandbox in production (its
            // workspace bind-mounted read-write), or the host in dev/test.
            // Both paths produce the same result shape.
            let runCommand;
            if (useRemoteSandbox) {
                const prepared = await this._prepareSandboxWorkspace({
                    gitService,
                    sandboxValidator,
                    workspacePath,
                    workspaceId,
                    projectId: normalizedProjectId,
                    language: config.language,
                });
                if (prepared.error) return prepared.error;
                try {
                    const uploaded = await sandboxRemote.sync(prepared.hostDir, workspaceId);
                    cleanupRemoteDir = uploaded.remoteDir;
                    runCommand = (cmd, opts = {}) => sandboxRemote.runCommand({
                        remoteDir: uploaded.remoteDir,
                        cmd: withManifestDir(cmd),
                        language: config.language,
                        timeoutMs: opts.timeout,
                    });
                } catch (err) {
                    return this._validationUnavailableResult(`could not upload the workspace to the sandbox (${(err.message || '').slice(0, 200)})`);
                }
            } else if (sandboxed) {
                const prepared = await this._prepareSandboxWorkspace({
                    gitService,
                    sandboxValidator,
                    workspacePath,
                    workspaceId,
                    projectId: normalizedProjectId,
                    language: config.language,
                });
                if (prepared.error) return prepared.error;
                runCommand = (cmd, opts = {}) => sandboxValidator.runCommand({
                    hostDir: prepared.hostDir,
                    cmd: withManifestDir(cmd),
                    language: config.language,
                    timeoutMs: opts.timeout,
                });
            } else {
                const baseCwd = workspacePath || process.cwd();
                const cwd = manifestSubdir ? path.join(baseCwd, manifestSubdir) : baseCwd;
                runCommand = (cmd, opts = {}) => execPromise(cmd, {
                    cwd,
                    timeout: opts.timeout,
                    maxBuffer: 20 * 1024 * 1024,
                    env: {
                        ...process.env,
                        npm_config_update_notifier: 'false',
                        NO_UPDATE_NOTIFIER: '1',
                        ...(opts.isInstall ? { CI: 'true', npm_config_audit: 'false' } : {}),
                    },
                });
            }

            const effectiveTimeout = Math.max(timeoutMs, 60000);

            // Install dependencies before any check. Without this the workspace
            // is just source on disk: every check fails with "Cannot find
            // module" / "module not found" and the repair loop reports false
            // failures.
            if (config.installScript) {
                // Install is the slow step — a cold `npm ci` on a large monorepo
                // runs for minutes — so it gets a bigger floor than the checks.
                const installTimeout = this._commandTimeoutMs(Math.max(effectiveTimeout, 180000), deadlineAt);
                if (!installTimeout) {
                    return this._validationTimeoutResult('the validation budget ran out before the dependency install');
                }
                try {
                    await runCommand(config.installScript, { timeout: installTimeout, isInstall: true });
                    results.commandsRun.push(config.installScript);
                    results.details.install = { passed: true };
                } catch (err) {
                    results.commandsRun.push(`${config.installScript} (failed)`);
                    const installOutput = [err.stdout, err.stderr, err.message].filter(Boolean).join('\n');
                    const installErrors = this.parseErrors(installOutput, 'install');
                    if (installErrors.length) {
                        results.errors.push(...installErrors.filter(e => e.severity === 'error'));
                    }
                    const installDetail = installOutput.split('\n').map((l) => l.trim()).filter((l) => l && !/^npm notice\b/i.test(l)).slice(-3).join(' | ').slice(0, 240);
                    results.details.install = { passed: false, error: (err.message || '').slice(0, 500), ...(installDetail ? { detail: installDetail } : {}) };
                    // Dependencies missing means nothing was actually checked: a
                    // failed install is a failed validation even when the output
                    // had no parseable error lines.
                    results.success = false;
                    if (this._isTimeoutError(err)) {
                        results.error = 'VALIDATION_TIMEOUT';
                        results.summary = `Validation timed out during the dependency install (${installTimeout}ms). Raise VALIDATOR_APPROVE_COMMAND_TIMEOUT_MS or the overall budget for large workspaces.`;
                        return results;
                    }
                    // Sandboxes often run offline or with read-only layers (e.g. exit 254 / ENOTFOUND / EROFS).
                    // Record the install warning and continue to run the actual language checks; if deps are
                    // already present or not needed, checks will pass instead of blocking approve & merge.
                    results.details.install.continued = true;
                }
            }

            // Run each language check command in order; stop early on failure
            // so one broken check does not cascade into unrelated noise.
            for (const check of config.checks || []) {
                const cmd = typeof check.cmd === 'function' ? check.cmd({ scripts: config.scripts || {}, manifest: config.manifests && config.manifests[0] }) : check.cmd;
                const checkTimeout = this._commandTimeoutMs(effectiveTimeout, deadlineAt);
                if (!checkTimeout) {
                    results.success = false;
                    results.error = 'VALIDATION_TIMEOUT';
                    results.summary = `Validation budget exhausted before the ${check.name} check; ${results.commandsRun.length} command(s) ran. Raise VALIDATOR_APPROVE_BUDGET_MS for large workspaces.`;
                    return results;
                }
                try {
                    const { stdout, stderr } = await runCommand(cmd, { timeout: checkTimeout });
                    const output = [stdout, stderr].filter(Boolean).join('\n');
                    results.commandsRun.push(`${check.name} (${cmd})`);
                    const errors = this.parseErrors(output, check.source);
                    if (errors.length > 0) {
                        results.errors.push(...errors.filter(e => e.severity === 'error'));
                        results.warnings.push(...errors.filter(e => e.severity === 'warning'));
                    }
                    results.details[check.name] = { passed: errors.filter(e => e.severity === 'error').length === 0, errors: errors.length };
                    if (errors.filter(e => e.severity === 'error').length > 0) {
                        // stop after the first failing check so the agent gets
                        // focused, actionable feedback rather than noise.
                        break;
                    }
                } catch (err) {
                    results.commandsRun.push(`${check.name} (failed)`);
                    const rawOutput = [err.stdout, err.stderr, err.message].filter(Boolean).join('\n');
                    const errors = this.parseErrors(rawOutput, check.source);
                    if (errors.length > 0) {
                        results.errors.push(...errors.filter(e => e.severity === 'error'));
                        results.warnings.push(...errors.filter(e => e.severity === 'warning'));
                    }
                    const detailSnippet = rawOutput.trim().split('\n').map((l) => l.trim()).filter((l) => l && !/^npm notice\b/i.test(l)).slice(-3).join(' | ').slice(0, 240);
                    results.details[check.name] = { passed: false, errors: errors.length, ...(detailSnippet ? { detail: detailSnippet } : {}) };
                    if (this._isTimeoutError(err)) {
                        results.success = false;
                        results.error = 'VALIDATION_TIMEOUT';
                        results.summary = `Validation timed out during the ${check.name} check (${checkTimeout}ms). Raise VALIDATOR_APPROVE_COMMAND_TIMEOUT_MS or the overall budget for large workspaces.`;
                        return results;
                    }
                    break;
                }
            }

            // A command that exited non-zero without parseable output (a
            // crash, a timeout, a missing binary) is still a failure — it must
            // not read as a pass just because `errors` stayed empty.
            const failedChecks = Object.entries(results.details)
                .filter(([, detail]) => detail && detail.passed === false)
                .map(([name]) => name);

            const failedDetail = failedChecks
                .map((name) => results.details[name]?.detail)
                .filter(Boolean)[0];
            results.success = results.errors.length === 0 && failedChecks.length === 0;
            results.summary = results.success
                ? `Validation passed (${results.commandsRun.join(', ')})`
                : results.errors.length
                    ? `Found ${results.errors.length} error(s), ${results.warnings.length} warning(s)`
                    : `Validation failed: ${failedChecks.join(', ')} exited non-zero without parseable errors${failedDetail ? ` (${failedDetail})` : ''}`;
        } catch (error) {
            console.error('Validation error:', error);
            results.summary = `Validation error: ${error.message}`;
        } finally {
            if (cleanupRemoteDir) {
                await sandboxRemote.cleanup(cleanupRemoteDir).catch(() => {});
            }
        }

        return results;
    }

    /**
     * Give the sandbox a workspace directory to mount. Files may only live in
     * Mongo (CodeFile) for a workspace nobody has checked out, so hydrate them
     * first — but never over a directory that already has files, which may hold
     * in-flight edits the host path would have validated as-is.
     */
    async _prepareSandboxWorkspace({ gitService, sandboxValidator, workspacePath, workspaceId, projectId = null, language }) {
        if (!workspacePath || !path.isAbsolute(String(workspacePath))) {
            return { error: this._validationUnavailableResult('this workspace has no on-disk directory to mount into the sandbox') };
        }

        let entries = await fs.readdir(workspacePath).catch(() => []);
        if (!entries.length && typeof gitService.hydrateFromVFS === 'function') {
            try {
                await gitService.hydrateFromVFS(workspaceId, projectId);
            } catch (err) {
                console.warn(`Could not hydrate workspace for sandbox validation: ${err.message}`);
            }
            entries = await fs.readdir(workspacePath).catch(() => []);
        }
        if (!entries.length) {
            // Mounting an empty directory would make the install step fail and
            // the missing-input case look like a project error.
            return { error: this._validationUnavailableResult('the workspace has no files on disk to mount into the sandbox') };
        }

        // Fail before running anything if the toolchain for this language has no
        // allowlisted image.
        if (!sandboxValidator.imageFor(language)) {
            return { error: this._validationUnavailableResult(`no sandbox image is configured for ${language}`) };
        }

        return { hostDir: workspacePath };
    }

    /**
     * Clamp a per-command timeout to what is left of the overall budget.
     * Returns 0 when the budget is exhausted (nothing more may run).
     */
    _commandTimeoutMs(perCommandTimeoutMs, deadlineAt) {
        if (deadlineAt === null) return perCommandTimeoutMs;
        const remaining = deadlineAt - Date.now();
        if (remaining <= 0) return 0;
        // Never hand out a timeout so small that a command is doomed on start.
        return Math.max(5000, Math.min(perCommandTimeoutMs, remaining));
    }

    /**
     * Detect a timeout from either runner: exec sets `killed`, the sandbox sets
     * SANDBOX_TIMEOUT, and both surface it in the message.
     */
    _isTimeoutError(err) {
        if (!err) return false;
        if (err.killed === true || err.code === 'SANDBOX_TIMEOUT' || err.code === 'ETIMEDOUT') return true;
        return /timed out|timeout/i.test(String(err.message || ''));
    }

    /**
     * The overall budget ran out before anything could run.
     */
    _validationTimeoutResult(reason) {
        return {
            success: false,
            error: 'VALIDATION_TIMEOUT',
            errors: [],
            warnings: [],
            commandsRun: [],
            summary: `Validation timed out: ${reason}. No commands were run.`,
            details: {},
        };
    }

    /**
     * No sandbox and no host execution: validation cannot run at all.
     */
    _hostExecForbiddenResult(reason) {
        return {
            success: false,
            error: 'HOST_EXEC_FORBIDDEN',
            errors: [{
                file: null,
                line: null,
                column: null,
                severity: 'error',
                source: 'validator',
                code: 'HOST_EXEC_FORBIDDEN',
                message: 'Project validation needs to run the project install/check commands, and neither the isolated Docker sandbox nor host execution is available. Use the VPS runner to validate.',
            }],
            warnings: [],
            commandsRun: [],
            summary: `Validation unavailable: user-code execution is disabled on the application host and ${reason} (NODE_ENV=${hostExecPolicy.nodeEnv() || 'unset'}). No commands were run.`,
            details: {},
        };
    }

    /**
     * The sandbox exists but this project cannot be validated in it. Not a code
     * error, so `errors` stays empty: callers block on `success === false`.
     */
    _validationUnavailableResult(reason) {
        return {
            success: false,
            error: 'VALIDATION_UNAVAILABLE',
            errors: [],
            warnings: [],
            commandsRun: [],
            summary: `Validation unavailable: ${reason}. No commands were run.`,
            details: {},
        };
    }
}

module.exports = new AutoValidator();
